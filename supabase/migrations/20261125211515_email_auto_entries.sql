-- Source restored from the successful Supabase migration call; matches remote migration version/name.
create extension if not exists pgcrypto with schema extensions;

-- One ingest key per user (only its SHA-256 hash is stored) and the account alerts go to.
create table public.ingest_keys (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  key_hash     text not null unique,
  account_id   text,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz
);
-- Emails already logged, so the same email is never logged twice.
create table public.ingested_emails (
  user_id    uuid not null references auth.users(id) on delete cascade,
  message_id text not null,
  record_id  text,
  created_at timestamptz not null default now(),
  primary key (user_id, message_id)
);
alter table public.ingest_keys enable row level security;
alter table public.ingested_emails enable row level security;
revoke all on public.ingest_keys, public.ingested_emails from anon, authenticated;

-- ---- signed-in user: manage the key ----
create or replace function public.create_ingest_key(p_account_id text) returns text
language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  k := 'ivy_' || encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.ingest_keys (user_id, key_hash, account_id)
  values (auth.uid(), encode(extensions.digest(k, 'sha256'), 'hex'), p_account_id)
  on conflict (user_id) do update
    set key_hash = excluded.key_hash, account_id = excluded.account_id, created_at = now(), last_used_at = null;
  return k; -- shown once; never stored in plain text
end $$;

create or replace function public.ingest_key_status() returns jsonb
language sql security definer set search_path = '' stable as $$
  select coalesce((select jsonb_build_object('exists', true, 'account_id', account_id, 'created_at', created_at, 'last_used_at', last_used_at,
                                             'logged', (select count(*) from public.ingested_emails e where e.user_id = k.user_id))
                   from public.ingest_keys k where k.user_id = auth.uid()), jsonb_build_object('exists', false))
$$;

create or replace function public.set_ingest_account(p_account_id text) returns void
language sql security definer set search_path = '' as $$
  update public.ingest_keys set account_id = p_account_id where user_id = auth.uid()
$$;

create or replace function public.revoke_ingest_key() returns void
language sql security definer set search_path = '' as $$
  delete from public.ingest_keys where user_id = auth.uid()
$$;

-- ---- ingest key holder: read context, add one transaction ----
create or replace function public.ingest_user(p_key text) returns uuid
language sql security definer set search_path = '' stable as $$
  select user_id from public.ingest_keys
  where p_key is not null and length(p_key) between 20 and 200
    and key_hash = encode(extensions.digest(p_key, 'sha256'), 'hex')
$$;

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
    -- latest title/category per merchant from earlier auto entries (reflects your corrections)
    'memory', coalesce((select jsonb_agg(m) from (
        select distinct on (lower(split_part(data->>'description', ' · ', 3)))
               split_part(data->>'description', ' · ', 3) as merchant, data->>'title' as title, data->>'categoryId' as "categoryId"
        from public.records
        where user_id = uid and table_name = 'transactions' and not deleted and data->>'description' like 'Auto · %'
        order by lower(split_part(data->>'description', ' · ', 3)), (data->>'dateTime')::bigint desc nulls last) m), '[]'),
    -- your own recent entries, as examples of how you title and categorise things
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

create or replace function public.ingest_transaction(p_key text, p_message_id text, p_row jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.ingest_user(p_key); rid text := p_row->>'id';
begin
  if uid is null then raise exception 'Invalid ingest key'; end if;
  if p_message_id is null or length(p_message_id) not between 1 and 300 then raise exception 'Bad message id'; end if;
  if exists (select 1 from public.ingested_emails where user_id = uid and message_id = p_message_id) then
    return jsonb_build_object('status', 'duplicate');
  end if;
  -- strict validation: only a plain income/expense into one of your own accounts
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
  insert into public.ingested_emails (user_id, message_id, record_id) values (uid, p_message_id, rid);
  update public.ingest_keys set last_used_at = now() where user_id = uid;
  return jsonb_build_object('status', 'created', 'id', rid);
end $$;

revoke execute on function public.create_ingest_key(text), public.ingest_key_status(), public.set_ingest_account(text),
  public.revoke_ingest_key(), public.ingest_user(text), public.ingest_context(text), public.ingest_transaction(text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.create_ingest_key(text), public.ingest_key_status(), public.set_ingest_account(text),
  public.revoke_ingest_key() to authenticated;
grant execute on function public.ingest_context(text), public.ingest_transaction(text, text, jsonb) to anon, authenticated;
