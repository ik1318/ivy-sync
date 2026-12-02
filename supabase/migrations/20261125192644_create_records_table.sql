-- Source restored from the successful Supabase migration call; matches remote migration version/name.
-- Generic synced store for all Ivy Wallet tables (accounts, transactions, categories, ...)
create sequence if not exists public.records_seq;

create table public.records (
  user_id    uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  table_name text        not null check (table_name in (
    'accounts','transactions','categories','budgets','plannedPaymentRules',
    'settings','exchangeRates','loans','loanRecords','tags','tagAssociations'
  )),
  id         text        not null,
  data       jsonb       not null,
  deleted    boolean     not null default false,
  seq        bigint      not null default nextval('public.records_seq'),
  updated_at timestamptz not null default now(),
  primary key (user_id, table_name, id)
);

create index records_user_seq_idx on public.records (user_id, seq);
create index records_user_table_idx on public.records (user_id, table_name) where not deleted;

-- Server-side cursor: every insert/update gets a new seq so clients can pull "everything after N".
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

grant select, insert, update, delete on public.records to authenticated;
grant usage, select on sequence public.records_seq to authenticated;

-- Live updates to every device
alter publication supabase_realtime add table public.records;
alter table public.records replica identity full;
