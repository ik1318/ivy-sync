# Ivy Sync

Ivy Wallet on your phone, the same data on your laptop, and an MCP server so AI can use it.

```
Phone app (ivy-wallet/, a fork)  <──┐
Laptop web app (web/)            <──┼──  Supabase project (free tier)  ──  MCP server (mcp/)
```

All three read and write one table, `records`, in your own Supabase project. See [ARCHITECTURE.md](ARCHITECTURE.md).

`ivy-wallet/` is a fork of [Ivy Wallet](https://github.com/Ivy-Apps/ivy-wallet) (GPL-3.0). This repository is
therefore GPL-3.0 as well; see `ivy-wallet/LICENSE`.

## Setup

1. **Supabase.** Create a free project, then apply the SQL in `supabase/migrations/` (table, row-level security,
   hardening). Put your project URL and *publishable* key in `web/src/supabase.ts` and
   `ivy-wallet/shared/data/core/src/main/java/com/ivy/data/sync/SyncClient.kt`.
   Never use the `service_role` / secret key anywhere in this repo.
2. **Account.** Open the web app, choose *Create account*. The database allows only one account (see migration), so
   create yours first. Use a strong, unique password.
3. **Web app** (`web/`): `npm install && npm run dev`, or deploy to Vercel with root directory `web`.
4. **Phone app** (`ivy-wallet/`): `./gradlew :app:installDebug`, then Settings > Cloud sync.
5. **MCP server** (`mcp/`): `npm install`, then
   `claude mcp add ivy-sync --scope user -e IVY_EMAIL=... -e IVY_PASSWORD=... -- npx tsx <path>/mcp/src/index.ts`.
   The credentials live only in your local MCP configuration.

## Security notes
- The publishable key in the web bundle is public by design. It grants nothing without a signed-in user, and
  row-level security limits each user to their own rows. No secret key is in this repository.
- The `anon` role has no access to `records`. Sign-ups are locked at the database level once an account exists.
- The web app is served with a strict Content-Security-Policy and no source maps (`web/vercel.json`).
- The phone stores its login tokens encrypted with an Android Keystore key. Firebase crash/analytics collection is
  disabled in this fork.
- Data on the server is stored as plain JSON (so the web app and AI can query it).
- Last write wins per row. A row with an unsent local edit on the phone is never overwritten.
