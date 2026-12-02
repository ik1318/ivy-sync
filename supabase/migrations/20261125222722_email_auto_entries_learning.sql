-- Source restored from the successful Supabase migration call; matches remote migration version/name.
-- Remember what was suggested for each auto entry, so later edits count as corrections.
alter table public.ingested_emails
  add column if not exists merchant text,
  add column if not exists suggested_title text,
  add column if not exists suggested_category_id text;

drop function if exists public.ingest_transaction(text, text, jsonb);
create function public.ingest_transaction(p_key text, p_message_id text, p_row jsonb, p_meta jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.ingest_user(p_key); rid text := p_row->>'id';
begin
  if uid is null then raise exception 'Invalid ingest key'; end if;
  if p_message_id is null or length(p_message_id) not between 1 and 300 then raise exception 'Bad message id'; end if;
  if exists (select 1 from public.ingested_emails where user_id = uid and message_id = p_message_id) then
    return jsonb_build_object('status', 'duplicate');
  end if;
  if rid !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Bad id'; end if;
  if p_row->>'type' not in ('INCOME', 'EXPENSE') then raise exception 'Bad type'; end if;
  if (p_row->>'amount')::numeric <= 0 or (p_row->>'amount')::numeric > 1000000 then raise exception 'Bad amount'; end if;
  if (p_row->>'dateTime') is null then raise exception 'Missing time'; end if;
  if not exists (select 1 from public.records where user_id = uid and table_name = 'accounts' and not deleted and id = p_row->>'accountId') then
    raise exception 'Unknown account';
  end if;
  if p_row->>'categoryId' is not null and not exists (
      select 1 from public.records where user_id = uid and table_name = 'categories' and not deleted and id = p_row->>'categoryId') then
    raise exception 'Unknown category';
  end if;
  if exists (select 1 from public.records where user_id = uid and table_name = 'transactions' and id = rid) then
    raise exception 'Id already used';
  end if;
  insert into public.records (user_id, table_name, id, data, deleted) values (uid, 'transactions', rid, p_row, false);
  insert into public.ingested_emails (user_id, message_id, record_id, merchant, suggested_title, suggested_category_id)
  values (uid, p_message_id, rid, left(p_meta->>'merchant', 200), left(p_meta->>'suggested_title', 200), left(p_meta->>'suggested_category_id', 80));
  update public.ingest_keys set last_used_at = now() where user_id = uid;
  return jsonb_build_object('status', 'created', 'id', rid);
end $$;
revoke execute on function public.ingest_transaction(text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.ingest_transaction(text, text, jsonb, jsonb) to anon;

-- Context for the server: your categories, history of auto entries (with what was suggested), and your own entries as style examples.
create or replace function public.ingest_context(p_key text) returns jsonb
language plpgsql security definer set search_path = '' stable as $$
declare uid uuid := public.ingest_user(p_key);
begin
  if uid is null then raise exception 'Invalid ingest key'; end if;
  return jsonb_build_object(
    'account_id', (select account_id from public.ingest_keys where user_id = uid),
    'base_currency', (select data->>'currency' from public.records where user_id = uid and table_name = 'settings' and not deleted limit 1),
    'accounts', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', data->>'name', 'currency', data->>'currency'))
                          from public.records where user_id = uid and table_name = 'accounts' and not deleted), '[]'),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', data->>'name'))
                            from public.records where user_id = uid and table_name = 'categories' and not deleted), '[]'),
    'history', coalesce((select jsonb_agg(h) from (
        select coalesce(e.merchant, split_part(r.data->>'description', ' · ', 3)) as merchant,
               r.data->>'title' as title, r.data->>'categoryId' as "categoryId", c.data->>'name' as category,
               extract(hour from to_timestamp((r.data->>'dateTime')::bigint / 1000) at time zone 'Asia/Singapore')::int as hour,
               (r.data->>'amount')::numeric as amount,
               e.suggested_title as "suggestedTitle", e.suggested_category_id as "suggestedCategoryId",
               (select s.data->>'name' from public.records s where s.user_id = uid and s.table_name = 'categories' and s.id = e.suggested_category_id and not s.deleted) as "suggestedCategory",
               (r.data->>'dateTime')::bigint as at
        from public.ingested_emails e
        join public.records r on r.user_id = e.user_id and r.table_name = 'transactions' and r.id = e.record_id and not r.deleted
        left join public.records c on c.user_id = r.user_id and c.table_name = 'categories' and c.id = r.data->>'categoryId' and not c.deleted
        where e.user_id = uid and r.data->>'dateTime' is not null
        order by (r.data->>'dateTime')::bigint desc limit 300) h), '[]'),
    'examples', coalesce((select jsonb_agg(x) from (
        select r.data->>'title' as title, c.data->>'name' as category, (r.data->>'amount')::numeric as amount,
               extract(hour from to_timestamp((r.data->>'dateTime')::bigint / 1000) at time zone 'Asia/Singapore')::int as hour
        from public.records r
        left join public.records c on c.user_id = r.user_id and c.table_name = 'categories' and c.id = r.data->>'categoryId' and not c.deleted
        where r.user_id = uid and r.table_name = 'transactions' and not r.deleted and r.data->>'type' = 'EXPENSE'
          and coalesce(r.data->>'title', '') <> '' and r.data->>'dateTime' is not null
          and coalesce(r.data->>'description', '') not like 'Auto · %'
        order by (r.data->>'dateTime')::bigint desc limit 60) x), '[]')
  );
end $$;
revoke execute on function public.ingest_context(text) from public, anon, authenticated;
grant execute on function public.ingest_context(text) to anon;
