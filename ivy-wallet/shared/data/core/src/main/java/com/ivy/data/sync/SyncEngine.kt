package com.ivy.data.sync

import android.content.Context
import androidx.room.InvalidationTracker
import com.ivy.data.DataObserver
import com.ivy.data.DataWriteEvent
import com.ivy.data.db.IvyRoomDatabase
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import timber.log.Timber
import java.util.concurrent.atomic.AtomicInteger
import javax.inject.Inject
import javax.inject.Singleton

data class SyncStatus(
    val email: String? = null,
    val syncing: Boolean = false,
    val connected: Boolean = false,
    val pending: Int = 0,
    val lastSyncMs: Long? = null,
    val error: String? = null,
)

/**
 * Two-way sync between the local Room database and the Supabase `records` table.
 *
 *  - Local edits are captured by SQLite triggers into an outbox and pushed.
 *  - Remote edits arrive over a realtime websocket (plus a periodic safety poll) and are
 *    applied to the local database, then the UI is told that data changed.
 *  - Conflicts: last write wins per row; a row with an unsent local edit is never overwritten.
 */
@Singleton
class SyncEngine @Inject constructor(
    @ApplicationContext private val context: Context,
    private val room: IvyRoomDatabase,
    private val dataObserver: DataObserver,
) {
    private val client = SyncClient(context)
    private val store = SyncStore(room)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val mutex = Mutex()
    private val trigger = Channel<Unit>(Channel.CONFLATED)
    private val refSeq = AtomicInteger(1)

    private val _status = MutableStateFlow(SyncStatus(email = client.currentSession()?.email))
    val status: StateFlow<SyncStatus> = _status

    /** Called (on a background thread) when auto-logged entries arrive from the server. */
    @Volatile
    var onAutoEntries: ((List<AutoEntry>) -> Unit)? = null

    @Volatile
    private var lastMessageMs = 0L
    private var loop: Job? = null
    private var socket: WebSocket? = null
    private var observer: InvalidationTracker.Observer? = null

    val isSignedIn: Boolean get() = client.currentSession() != null

    /** Starts syncing if signed in. Safe to call repeatedly. */
    fun start() {
        if (!isSignedIn || loop?.isActive == true) return
        observeLocalChanges()
        loop = scope.launch {
            launch { runWorker() }
            launch { runRealtime() }
            launch { runSafetyPoll() }
            requestSync()
        }
    }

    private fun stop() {
        loop?.cancel()
        loop = null
        socket?.cancel()
        socket = null
        observer?.let { room.invalidationTracker.removeObserver(it) }
        observer = null
    }

    fun requestSync() {
        trigger.trySend(Unit)
    }

    /** One full sync right now (used by the background worker). No-op when signed out. */
    suspend fun syncNow() {
        if (isSignedIn) syncOnce()
    }

    suspend fun signIn(email: String, password: String) = withContext(Dispatchers.IO) {
        client.signIn(email.trim(), password)
        onSignedIn()
    }

    suspend fun signUp(email: String, password: String) = withContext(Dispatchers.IO) {
        client.signUp(email.trim(), password)
        onSignedIn()
    }

    /** Called after a successful sign-in (the app uses it to start the always-on live sync service). */
    @Volatile
    var onSignedInHook: (() -> Unit)? = null

    private fun onSignedIn() {
        _status.update { it.copy(email = client.currentSession()?.email, error = null) }
        start()
        runCatching { onSignedInHook?.invoke() }
    }

    fun signOut() {
        stop()
        client.signOut()
        _status.value = SyncStatus()
    }

    /** Queues every local row for upload, then syncs. Use after the first sign-in. */
    suspend fun uploadEverything() = withContext(Dispatchers.IO) {
        store.enqueueAll()
        requestSync()
    }

    // ---- workers ----

    private fun observeLocalChanges() {
        if (observer != null) return
        val tables = arrayOf(
            "accounts", "categories", "transactions", "budgets", "planned_payment_rules",
            "settings", "exchange_rates", "loans", "loan_records", "tags", "tags_association"
        )
        val obs = object : InvalidationTracker.Observer(tables) {
            override fun onInvalidated(tables: Set<String>) = requestSync()
        }
        observer = obs
        room.invalidationTracker.addObserver(obs)
    }

    private suspend fun runWorker() {
        for (ignored in trigger) {
            delay(300) // coalesce bursts of edits
            runCatching { syncOnce() }.onFailure { e ->
                Timber.w(e, "Sync failed")
                _status.update { it.copy(syncing = false, error = e.message ?: "Sync failed") }
                delay(15_000)
                requestSync()
            }
        }
    }

    private suspend fun runSafetyPoll() {
        while (scope.isActive) {
            delay(2 * 60_000L)
            requestSync()
        }
    }

    private suspend fun runRealtime() {
        var backoff = 2_000L
        while (scope.isActive) {
            val closed = Channel<Unit>(Channel.CONFLATED)
            lastMessageMs = System.currentTimeMillis()
            val heartbeat = scope.launch {
                while (true) {
                    delay(25_000)
                    // The server answers every heartbeat. Silence means the connection died quietly
                    // (common on mobile networks): reconnect instead of waiting for a close that never comes.
                    if (System.currentTimeMillis() - lastMessageMs > 70_000) {
                        closed.trySend(Unit)
                        break
                    }
                    socket?.send(frame("phoenix", "heartbeat", buildJsonObject { }))
                }
            }
            try {
                val request = Request.Builder().url(SyncConfig.REALTIME_URL).build()
                socket = client.http.newWebSocket(request, object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: Response) {
                        val join = buildJsonObject {
                            put("config", buildJsonObject {
                                put("postgres_changes", kotlinx.serialization.json.JsonArray(listOf(
                                    buildJsonObject {
                                        put("event", JsonPrimitive("*"))
                                        put("schema", JsonPrimitive("public"))
                                        put("table", JsonPrimitive("records"))
                                    }
                                )))
                            })
                            put("access_token", JsonPrimitive(client.accessToken()))
                        }
                        webSocket.send(frame("realtime:ivy-records", "phx_join", join))
                    }

                    override fun onMessage(webSocket: WebSocket, text: String) {
                        lastMessageMs = System.currentTimeMillis()
                        if (text.contains("\"phx_reply\"") && text.contains("\"ok\"")) {
                            _status.update { it.copy(connected = true) }
                            requestSync() // catch up on anything missed while offline
                        }
                        if (text.contains("postgres_changes")) requestSync()
                    }

                    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                        closed.trySend(Unit)
                    }

                    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                        Timber.w(t, "Realtime socket failed")
                        closed.trySend(Unit)
                    }
                })
                // Reconnect before the access token expires so the subscription keeps its auth.
                kotlinx.coroutines.withTimeoutOrNull(45 * 60_000L) { closed.receive() }
                backoff = 2_000L
            } catch (e: Exception) {
                Timber.w(e, "Realtime error")
            } finally {
                heartbeat.cancel()
                socket?.cancel()
                socket = null
                _status.update { it.copy(connected = false) }
            }
            delay(backoff)
            backoff = (backoff * 2).coerceAtMost(60_000L)
        }
    }

    private fun frame(topic: String, event: String, payload: JsonObject): String =
        buildJsonObject {
            put("topic", JsonPrimitive(topic))
            put("event", JsonPrimitive(event))
            put("payload", payload)
            put("ref", JsonPrimitive(refSeq.getAndIncrement().toString()))
        }.toString()

    // ---- the sync itself ----

    private suspend fun syncOnce() = mutex.withLock {
        if (!isSignedIn) return@withLock
        _status.update { it.copy(syncing = true, error = null) }

        // 1. push local changes
        while (true) {
            val batch = store.nextBatch(BATCH) ?: break
            val records = batch.changes.mapNotNull { change ->
                val table = SyncSchema.table(change.table) ?: return@mapNotNull null
                val data = if (change.deleted) null else store.readRow(table, change.rowId)
                Triple(table, change.rowId, data) // row gone before we read it => tombstone
            }
            if (records.isNotEmpty()) client.upsert(records)
            store.clearOutboxUpTo(batch.maxSeq)
        }

        // 2. pull remote changes
        var cursor = store.getState(SyncSchema.KEY_CURSOR)?.toLongOrNull() ?: 0L
        val firstSync = cursor == 0L // the initial download is history, not news
        var appliedAny = false
        val newAuto = ArrayList<AutoEntry>()
        while (true) {
            val page = client.pull(cursor, BATCH)
            if (page.isEmpty()) break
            val result = store.applyRemote(page, notify = !firstSync)
            if (result.applied > 0) appliedAny = true
            newAuto += result.newAuto
            cursor = page.last().seq
            store.setState(SyncSchema.KEY_CURSOR, cursor.toString())
            if (page.size < BATCH) break
        }

        if (appliedAny) {
            room.invalidationTracker.refreshVersionsAsync()
            dataObserver.invalidateCaches() // cached accounts/categories/tags would otherwise stay stale
            dataObserver.post(DataWriteEvent.AllDataChange)
        }
        if (newAuto.isNotEmpty()) runCatching { onAutoEntries?.invoke(newAuto) }
        _status.update {
            it.copy(
                syncing = false,
                pending = store.pendingCount(),
                lastSyncMs = System.currentTimeMillis(),
                error = null,
            )
        }
    }

    private companion object {
        const val BATCH = 200
    }
}
