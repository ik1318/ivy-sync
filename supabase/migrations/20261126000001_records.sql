-- Generic synced store for all Ivy Wallet tables.
create sequence if not exists public.records_seq;

create table public.records (
  user_id    uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  table_name text        not null check (table_name in (
    'accounts','transactions','categories','budgets','planned_payment_rules',
    'settings','exchange_rates','loans','loan_records','tags','tags_association'
  )),
  id         text        not null,
  data       jsonb       not null,
  deleted    boolean     not null default false,
  seq        bigint      not null default nextval('public.records_seq'),
  updated_at timestamptz not null default now(),
  primary key (user_id, table_name, id),
  constraint records_data_size_check check (octet_length(data::text) <= 20000)
);

create index records_user_seq_idx on public.records (user_id, seq);
create index records_user_table_idx on public.records (user_id, table_name) where not deleted;

create or replace function public.records_touch() returns trigger
language plpgsql set search_path = public as $$
begin
  new.seq := nextval('public.records_seq');
  new.updated_at := now();
  return new;
end $$;
create trigger records_touch_trg before insert or update on public.records
for each row execute function public.records_touch();

alter table public.records enable row level security;
create policy records_select on public.records for select to authenticated using (user_id = auth.uid());
create policy records_insert on public.records for insert to authenticated with check (user_id = auth.uid());
create policy records_update on public.records for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy records_delete on public.records for delete to authenticated using (user_id = auth.uid());

-- Least privilege: anon gets nothing; signed-in users get the four row operations (limited to their rows by RLS).
revoke all on public.records from anon;
revoke truncate, references, trigger on public.records from authenticated;
grant select, insert, update, delete on public.records to authenticated;
revoke all on sequence public.records_seq from anon;
grant usage, select on sequence public.records_seq to authenticated;
revoke execute on function public.records_touch() from public, anon, authenticated;

-- Live updates to every device
alter publication supabase_realtime add table public.records;
alter table public.records replica identity full;

-- Personal-use lock: refuse to create a second account while one exists.
create or replace function public.block_extra_signups() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from auth.users) >= 1 then
    raise exception 'Sign-ups are closed for this project';
  end if;
  return new;
end $$;
revoke execute on function public.block_extra_signups() from public, anon, authenticated;
create trigger block_extra_signups_trg before insert on auth.users
for each row execute function public.block_extra_signups();
