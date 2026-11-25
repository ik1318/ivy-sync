package com.ivy.data.sync

import android.database.Cursor
import androidx.sqlite.db.SupportSQLiteDatabase
import com.ivy.data.db.IvyRoomDatabase
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.buildJsonObject

internal data class OutboxChange(val table: String, val rowId: String, val deleted: Boolean)

internal data class OutboxBatch(val changes: List<OutboxChange>, val maxSeq: Long)

/** A transaction that the email auto-entry feature added on the server (shown as a notification). */
data class AutoEntry(
    val id: String,
    val type: String,
    val amount: Double,
    val title: String?,
    val category: String?,
    val currency: String?,
)

internal data class ApplyResult(val applied: Int, val newAuto: List<AutoEntry>)

internal data class RemoteRecord(
    val table: String,
    val rowId: String,
    val data: JsonObject?,
    val deleted: Boolean,
    val seq: Long,
)

/**
 * Raw SQLite access for sync. Rows travel as {column: value} JSON using SQLite's own storage
 * types (UUIDs as text, dates as epoch millis, booleans as 0/1), so a round trip never goes
 * through Room's type converters and never loses data.
 */
internal class SyncStore(private val room: IvyRoomDatabase) {
    private val db: SupportSQLiteDatabase get() = room.openHelper.writableDatabase

    // ---- outbox ----

    fun nextBatch(limit: Int): OutboxBatch? {
        val rows = ArrayList<Triple<String, String, String>>()
        var maxSeq = 0L
        db.query("SELECT seq, tbl, rowId, op FROM ${SyncSchema.OUTBOX} ORDER BY seq LIMIT $limit")
            .use { c ->
                while (c.moveToNext()) {
                    maxSeq = c.getLong(0)
                    rows += Triple(c.getString(1), c.getString(2), c.getString(3))
                }
            }
        if (rows.isEmpty()) return null
        // Keep only the latest operation per row.
        val latest = LinkedHashMap<Pair<String, String>, Boolean>()
        for ((tbl, rowId, op) in rows) {
            latest.remove(tbl to rowId)
            latest[tbl to rowId] = op == "D"
        }
        val changes = latest.map { (key, deleted) -> OutboxChange(key.first, key.second, deleted) }
        return OutboxBatch(changes, maxSeq)
    }

    fun clearOutboxUpTo(seq: Long) {
        db.execSQL("DELETE FROM ${SyncSchema.OUTBOX} WHERE seq <= ?", arrayOf<Any>(seq))
    }

    fun hasPending(table: String, rowId: String): Boolean =
        db.query(
            "SELECT 1 FROM ${SyncSchema.OUTBOX} WHERE tbl = ? AND rowId = ? LIMIT 1",
            arrayOf<Any>(table, rowId)
        ).use { it.moveToFirst() }

    fun pendingCount(): Int =
        db.query("SELECT COUNT(*) FROM ${SyncSchema.OUTBOX}").use { if (it.moveToFirst()) it.getInt(0) else 0 }

    /** Queue every existing row for upload (first sync, or "upload everything"). */
    fun enqueueAll() {
        room.runInTransaction {
            for (t in SyncSchema.tables) {
                db.execSQL(
                    "INSERT INTO ${SyncSchema.OUTBOX} (tbl, rowId, op) " +
                        "SELECT '${t.name}', ${t.idExpr()}, 'U' FROM ${t.name}"
                )
            }
        }
    }

    // ---- state ----

    fun getState(key: String): String? =
        db.query("SELECT value FROM ${SyncSchema.STATE} WHERE key = ?", arrayOf<Any>(key))
            .use { if (it.moveToFirst()) it.getString(0) else null }

    fun setState(key: String, value: String) {
        db.execSQL(
            "INSERT OR REPLACE INTO ${SyncSchema.STATE} (key, value) VALUES (?, ?)",
            arrayOf<Any>(key, value)
        )
    }

    // ---- rows ----

    fun readRow(table: SyncedTable, rowId: String): JsonObject? =
        db.query("SELECT * FROM ${table.name} WHERE ${table.idExpr()} = ?", arrayOf<Any>(rowId))
            .use { c -> if (c.moveToFirst()) c.toJson() else null }

    /** Applies remote changes without feeding them back into the outbox. */
    fun applyRemote(records: List<RemoteRecord>, notify: Boolean): ApplyResult {
        var applied = 0
        val newAuto = ArrayList<AutoEntry>()
        room.runInTransaction {
            setState(SyncSchema.KEY_APPLYING, "1")
            try {
                for (r in records) {
                    val table = SyncSchema.table(r.table) ?: continue
                    if (hasPending(r.table, r.rowId)) continue // local edit wins; it is pushed next
                    try {
                        val auto = if (notify && table.name == "transactions" && r.data != null && !r.deleted) {
                            autoEntryOrNull(r)
                        } else null
                        if (r.deleted || r.data == null) {
                            db.execSQL(
                                "DELETE FROM ${table.name} WHERE ${table.idExpr()} = ?",
                                arrayOf<Any>(r.rowId)
                            )
                        } else {
                            upsert(table, r.data)
                        }
                        auto?.let { newAuto += it }
                        applied++
                    } catch (e: Exception) {
                        // One bad row must not block the rest of the sync.
                        timber.log.Timber.w(e, "Skipping remote row ${r.table}/${r.rowId}")
                    }
                }
            } finally {
                db.execSQL("DELETE FROM ${SyncSchema.STATE} WHERE key = '${SyncSchema.KEY_APPLYING}'")
            }
        }
        return ApplyResult(applied, newAuto)
    }

    private fun queryString(sql: String, vararg args: String): String? =
        db.query(sql, args.map { it as Any }.toTypedArray()).use { if (it.moveToFirst() && !it.isNull(0)) it.getString(0) else null }

    /** New (not yet stored), recent, auto-logged transaction: worth a notification. */
    private fun autoEntryOrNull(r: RemoteRecord): AutoEntry? {
        val d = r.data ?: return null
        val description = (d["description"] as? JsonPrimitive)?.contentOrNull ?: return null
        if (!description.startsWith("Auto · ")) return null
        val millis = (d["dateTime"] as? JsonPrimitive)?.longOrNull ?: return null
        if (System.currentTimeMillis() - millis > 24 * 3600_000L) return null // old history, not news
        if (queryString("SELECT id FROM transactions WHERE id = ?", r.rowId) != null) return null // already had it
        val amount = (d["amount"] as? JsonPrimitive)?.doubleOrNull ?: return null
        val category = (d["categoryId"] as? JsonPrimitive)?.contentOrNull
            ?.let { queryString("SELECT name FROM categories WHERE id = ?", it) }
        val account = (d["accountId"] as? JsonPrimitive)?.contentOrNull
        val currency = account?.let { queryString("SELECT currency FROM accounts WHERE id = ?", it) }
            ?: queryString("SELECT currency FROM settings LIMIT 1")
        return AutoEntry(
            id = r.rowId,
            type = (d["type"] as? JsonPrimitive)?.contentOrNull ?: "EXPENSE",
            amount = amount,
            title = (d["title"] as? JsonPrimitive)?.contentOrNull,
            category = category,
            currency = currency,
        )
    }

    private fun localColumns(table: String): Set<String> =
        db.query("PRAGMA table_info($table)").use { c ->
            val nameIdx = c.getColumnIndexOrThrow("name")
            buildSet { while (c.moveToNext()) add(c.getString(nameIdx)) }
        }

    private fun upsert(table: SyncedTable, data: JsonObject) {
        val columns = localColumns(table.name)
        val entries = data.entries.filter { it.key in columns }
        if (entries.isEmpty()) return
        val sql = "INSERT OR REPLACE INTO ${table.name} (" +
            entries.joinToString(",") { "\"${it.key}\"" } + ") VALUES (" +
            entries.joinToString(",") { "?" } + ")"
        db.execSQL(sql, entries.map { it.value.toSqlArg() }.toTypedArray())
    }

    private fun Cursor.toJson(): JsonObject = buildJsonObject {
        for (i in 0 until columnCount) {
            val name = getColumnName(i)
            val value: JsonElement = when (getType(i)) {
                Cursor.FIELD_TYPE_NULL -> JsonNull
                Cursor.FIELD_TYPE_INTEGER -> JsonPrimitive(getLong(i))
                Cursor.FIELD_TYPE_FLOAT -> JsonPrimitive(getDouble(i))
                Cursor.FIELD_TYPE_STRING -> JsonPrimitive(getString(i))
                else -> JsonNull // blobs are not used by Ivy's synced tables
            }
            put(name, value)
        }
    }

    private fun JsonElement.toSqlArg(): Any? {
        if (this !is JsonPrimitive || this is JsonNull) return null
        if (isString) return content
        booleanOrNull?.let { return if (it) 1L else 0L }
        val text = content
        return if (text.contains('.') || text.contains('e') || text.contains('E')) {
            text.toDouble()
        } else {
            text.toLong()
        }
    }
}
