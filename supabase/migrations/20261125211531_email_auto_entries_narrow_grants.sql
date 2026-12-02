-- Source restored from the successful Supabase migration call; matches remote migration version/name.
revoke execute on function public.ingest_context(text), public.ingest_transaction(text, text, jsonb) from authenticated;
