# Ivy Sync: architecture

Goal: one source of truth for Ivy Wallet data, on a free hosting tier, real-time synced between the Android app and a new laptop web app, with an MCP server so AI can do everything a human can.

## Findings from the Ivy code (ivy-wallet @ eb08c93, Room DB v130)
- Local Room/SQLite DB `ivywallet.db`, 12 tables: accounts, transactions, categories, budgets, plannedPaymentRules, settings, users, exchangeRates, loans, loanRecords, tags, tagAssociations.
- All primary keys are UUIDs, so rows can merge across devices without ID clashes.
- Old cloud-sync fields (`isSynced`, `isDeleted`) are obsolete. They are not usable for the new sync.
- `DataObserver.post(DataWriteEvent.AllDataChange)` already refreshes the UI after bulk writes. Remote changes can use it.
- Backup JSON (`BackupDataUseCase`) has every key defaulting to an empty list. The Play Store backup (no loans or tags keys) imports cleanly.
- Backup file is UTF-16 JSON inside a zip.
- Features (Gradle modules) the web app must match: home, accounts, categories, transactions, edit-transaction, planned-payments, budgets, loans, reports, piechart, search, exchange-rates, tags, balance, settings, import-data (CSV and backup), widgets (phone-only).

## Design
1. **Backend: Supabase free tier** (Postgres, Auth, Realtime).
   - One generic table `records(user_id, table_name, id, data jsonb, updated_at, deleted)`. It follows Ivy's schema changes without backend migrations.
   - SQL views give typed access for analytics.
   - Row-level security: one user sees only their own rows.
2. **Android fork** (new applicationId, runs beside the Play Store app).
   - Room stays as the local cache, so the app works offline.
   - SQLite triggers on all synced tables write changes to an outbox table (DB version 131 migration).
   - A sync engine pushes the outbox and pulls remote changes, applying them with the triggers suppressed. Remote changes then post `AllDataChange` to refresh the UI.
   - Supabase Realtime gives live updates. A pull on app start and on reconnect covers anything missed.
   - No feature code is rewritten.
3. **Web app** (React + TypeScript + Vite): same features, reads and writes `records`, subscribes to Realtime. Business logic (balances, currency conversion, planned payments, budgets) is ported from Ivy's Kotlin domain code.
4. **MCP server** (Node/TypeScript): tools for create, read, update and delete on every entity, plus balances, reports and search. It uses the same backend and rules as the web app.
5. **Migration:** old backup zip imports into the new build through Ivy's own import. Counts are compared before the Play Store app is removed.

## Known trade-offs
- Data on the server is plaintext, which is what lets the web app and MCP server query it. It carries no name, but it is financial data on a third party's free tier. End-to-end encryption would block server-side queries and is not used.
- Conflicts: last write wins per row, by `updated_at`. Deletes are tombstones.
- Free tier limits: Supabase pauses inactive projects after a period of no use, and this needs checking before relying on it.
- Supabase signup needs an email. A dedicated address is enough.
