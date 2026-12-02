-- Source restored from the successful Supabase migration call; matches remote migration version/name.
alter table public.records drop constraint records_table_name_check;
alter table public.records add constraint records_table_name_check check (table_name in (
  'accounts','transactions','categories','budgets','planned_payment_rules',
  'settings','exchange_rates','loans','loan_records','tags','tags_association'
));
