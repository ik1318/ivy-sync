package com.ivy.data.sync

import android.content.Context
import com.ivy.data.sync.SyncConfig.ANON_KEY
import com.ivy.data.sync.SyncConfig.BASE_URL
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Public project settings. The publishable (anon) key is designed to ship inside apps: it grants
 * nothing by itself, and row-level security limits every signed-in user to their own rows.
 */
object SyncConfig {
    const val BASE_URL = "https://qoojdxfbvefzotkizrqf.supabase.co"
    const val ANON_KEY = "sb_publishable_1Q8iA5y8vuXr_YYWAhzqng_Z2IvAi2g"
    val REALTIME_URL = BASE_URL.replace("https://", "wss://") +
        "/realtime/v1/websocket?apikey=$ANON_KEY&vsn=1.0.0"
}

class SyncException(message: String, cause: Throwable? = null) : IOException(message, cause)

data class SyncSession(
    val email: String,
    val userId: String,
    val accessToken: String,
    val refreshToken: String,
    val expiresAtMs: Long,
)

internal class SyncClient(context: Context) {
    private val secure = SecureStore(context)
    private val json = Json { ignoreUnknownKeys = true }
    private val jsonType = "application/json".toMediaType()

    val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .build()

    @Volatile
    private var session: SyncSession? = loadSession()

    fun currentSession(): SyncSession? = session

    // ---- auth ----

    fun signIn(email: String, password: String): SyncSession {
        val body = buildJsonObject {
            put("email", JsonPrimitive(email))
            put("password", JsonPrimitive(password))
        }
        return authRequest("password", body, email)
    }

    fun signUp(email: String, password: String): SyncSession {
        val body = buildJsonObject {
            put("email", JsonPrimitive(email))
            put("password", JsonPrimitive(password))
        }
        val request = Request.Builder()
            .url("$BASE_URL/auth/v1/signup")
            .header("apikey", ANON_KEY)
            .post(body.toString().toRequestBody(jsonType))
            .build()
        val obj = execute(request).jsonObject
        // With email confirmation off the response contains a session; otherwise sign in is needed.
        if (obj["access_token"] == null) {
            throw SyncException("Account created. Confirm the email, then sign in.")
        }
        return saveSession(obj, email)
    }

    fun signOut() {
        session = null
        secure.clear()
    }

    /** Returns a valid access token, refreshing it shortly before it expires. */
    @Synchronized
    fun accessToken(): String {
        val s = session ?: throw SyncException("Not signed in")
        if (System.currentTimeMillis() < s.expiresAtMs - 60_000) return s.accessToken
        val body = buildJsonObject { put("refresh_token", JsonPrimitive(s.refreshToken)) }
        session = authRequest("refresh_token", body, s.email)
        return session!!.accessToken
    }

    private fun authRequest(grant: String, body: JsonObject, email: String): SyncSession {
        val request = Request.Builder()
            .url("$BASE_URL/auth/v1/token?grant_type=$grant")
            .header("apikey", ANON_KEY)
            .post(body.toString().toRequestBody(jsonType))
            .build()
        return saveSession(execute(request).jsonObject, email)
    }

    private fun saveSession(obj: JsonObject, email: String): SyncSession {
        val expiresIn = obj["expires_in"]?.jsonPrimitive?.long ?: 3600L
        val s = SyncSession(
            email = email,
            userId = obj["user"]!!.jsonObject["id"]!!.jsonPrimitive.content,
            accessToken = obj["access_token"]!!.jsonPrimitive.content,
            refreshToken = obj["refresh_token"]!!.jsonPrimitive.content,
            expiresAtMs = System.currentTimeMillis() + expiresIn * 1000,
        )
        secure.put("email", s.email)
        secure.put("userId", s.userId)
        secure.put("access", s.accessToken)
        secure.put("refresh", s.refreshToken)
        secure.put("expires", s.expiresAtMs.toString())
        session = s
        return s
    }

    private fun loadSession(): SyncSession? {
        val access = secure.get("access") ?: return null
        return SyncSession(
            email = secure.get("email") ?: "",
            userId = secure.get("userId") ?: "",
            accessToken = access,
            refreshToken = secure.get("refresh") ?: "",
            expiresAtMs = secure.get("expires")?.toLongOrNull() ?: 0L,
        )
    }

    // ---- data ----

    /** Uploads changes. A deleted row is sent as a tombstone so other devices delete it too. */
    fun upsert(records: List<Triple<SyncedTable, String, JsonObject?>>) {
        val userId = session?.userId ?: throw SyncException("Not signed in")
        val rows = JsonArray(
            records.map { (table, rowId, data) ->
                buildJsonObject {
                    put("user_id", JsonPrimitive(userId))
                    put("table_name", JsonPrimitive(table.name))
                    put("id", JsonPrimitive(rowId))
                    put("data", data ?: buildJsonObject { })
                    put("deleted", JsonPrimitive(data == null))
                }
            }
        )
        val request = restRequest("records?on_conflict=user_id,table_name,id")
            .header("Prefer", "resolution=merge-duplicates,return=minimal")
            .post(rows.toString().toRequestBody(jsonType))
            .build()
        execute(request)
    }

    fun pull(afterSeq: Long, limit: Int): List<RemoteRecord> {
        val request = restRequest(
            "records?select=table_name,id,data,deleted,seq&seq=gt.$afterSeq&order=seq.asc&limit=$limit"
        ).get().build()
        return execute(request).jsonArray.map { e ->
            val o = e.jsonObject
            RemoteRecord(
                table = o["table_name"]!!.jsonPrimitive.content,
                rowId = o["id"]!!.jsonPrimitive.content,
                data = (o["data"] as? JsonObject)?.takeIf { it.isNotEmpty() },
                deleted = o["deleted"]!!.jsonPrimitive.boolean,
                seq = o["seq"]!!.jsonPrimitive.long,
            )
        }
    }

    private fun restRequest(path: String): Request.Builder = Request.Builder()
        .url("$BASE_URL/rest/v1/$path")
        .header("apikey", ANON_KEY)
        .header("Authorization", "Bearer ${accessToken()}")

    private fun execute(request: Request): JsonElement {
        try {
            http.newCall(request).execute().use { response ->
                val text = response.body?.string().orEmpty()
                if (!response.isSuccessful) {
                    val msg = runCatching {
                        val o = json.parseToJsonElement(text).jsonObject
                        (o["msg"] ?: o["message"] ?: o["error_description"] ?: o["error"])
                            ?.jsonPrimitive?.content
                    }.getOrNull() ?: text.take(200)
                    throw SyncException("HTTP ${response.code}: $msg")
                }
                return if (text.isBlank()) JsonObject(emptyMap()) else json.parseToJsonElement(text)
            }
        } catch (e: SyncException) {
            throw e
        } catch (e: IOException) {
            throw SyncException("Network error: ${e.message}", e)
        }
    }
}
