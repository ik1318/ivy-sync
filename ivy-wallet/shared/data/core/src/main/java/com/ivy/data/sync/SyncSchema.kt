package com.ivy.data.sync

import androidx.sqlite.db.SupportSQLiteDatabase

/** A Room table that is mirrored to the server. [keyColumns] build the record id. */
internal data class SyncedTable(val name: String, val keyColumns: List<String>) {
    /** SQL expression for the record id, optionally prefixed by a trigger alias (NEW./OLD.). */
    fun idExpr(alias: String? = null): String {
        val prefix = alias?.let { "$it." } ?: ""
        return keyColumns.joinToString(" || '|' || ") { "$prefix\"$it\"" }
    }
}

/**
 * Change tracking for sync. SQLite triggers copy every insert/update/delete on the synced
 * tables into [OUTBOX], so no feature code has to know about sync. Everything is idempotent
 * (IF NOT EXISTS), so it runs on every database open and needs no Room schema change.
 */
internal object SyncSchema {
    const val OUTBOX = "sync_outbox"
    const val STATE = "sync_state"
    const val KEY_APPLYING = "applying"
    const val KEY_CURSOR = "cursor"

    val tables = listOf(
        SyncedTable("accounts", listOf("id")),
        SyncedTable("categories", listOf("id")),
        SyncedTable("transactions", listOf("id")),
        SyncedTable("budgets", listOf("id")),
        SyncedTable("planned_payment_rules", listOf("id")),
        SyncedTable("settings", listOf("id")),
        SyncedTable("exchange_rates", listOf("baseCurrency", "currency")),
        SyncedTable("loans", listOf("id")),
        SyncedTable("loan_records", listOf("id")),
        SyncedTable("tags", listOf("id")),
        SyncedTable("tags_association", listOf("tagId", "associatedId")),
    )

    fun table(name: String): SyncedTable? = tables.firstOrNull { it.name == name }

    fun install(db: SupportSQLiteDatabase) {
        db.execSQL(
            "CREATE TABLE IF NOT EXISTS $OUTBOX (" +
                "seq INTEGER PRIMARY KEY AUTOINCREMENT, " +
                "tbl TEXT NOT NULL, rowId TEXT NOT NULL, op TEXT NOT NULL)"
        )
        db.execSQL(
            "CREATE TABLE IF NOT EXISTS $STATE (key TEXT PRIMARY KEY NOT NULL, value TEXT)"
        )
        // A crash mid-apply must not leave tracking switched off.
        db.execSQL("DELETE FROM $STATE WHERE key = '$KEY_APPLYING'")

        val notApplying = "WHEN (SELECT value FROM $STATE WHERE key = '$KEY_APPLYING') IS NOT '1'"
        for (t in tables) {
            db.execSQL(
                "CREATE TRIGGER IF NOT EXISTS sync_ai_${t.name} AFTER INSERT ON ${t.name} $notApplying " +
                    "BEGIN INSERT INTO $OUTBOX (tbl, rowId, op) " +
                    "VALUES ('${t.name}', ${t.idExpr("NEW")}, 'U'); END"
            )
            db.execSQL(
                "CREATE TRIGGER IF NOT EXISTS sync_au_${t.name} AFTER UPDATE ON ${t.name} $notApplying " +
                    "BEGIN INSERT INTO $OUTBOX (tbl, rowId, op) " +
                    "VALUES ('${t.name}', ${t.idExpr("NEW")}, 'U'); END"
            )
            db.execSQL(
                "CREATE TRIGGER IF NOT EXISTS sync_ad_${t.name} AFTER DELETE ON ${t.name} $notApplying " +
                    "BEGIN INSERT INTO $OUTBOX (tbl, rowId, op) " +
                    "VALUES ('${t.name}', ${t.idExpr("OLD")}, 'D'); END"
            )
        }
    }
}
