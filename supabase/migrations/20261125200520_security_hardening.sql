-- Source restored from the successful Supabase migration call; matches remote migration version/name.
-- 1. Least privilege on records: anon gets nothing; signed-in users only the four row operations (RLS limits them to their own rows).
revoke all on public.records from anon;
revoke truncate, references, trigger on public.records from authenticated;
revoke all on sequence public.records_seq from anon;

-- 2. The sequence-stamping trigger function is internal; it must not be callable as an API function.
revoke execute on function public.records_touch() from public, anon, authenticated;

-- 3. Cap the size of one stored row so an account cannot be used to stuff the database.
alter table public.records add constraint records_data_size_check check (octet_length(data::text) <= 20000);

-- 4. Personal-use lock: refuse to create a second account while one exists, even if sign-ups are left open.
create or replace function public.block_extra_signups() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from auth.users) >= 1 then
    raise exception 'Sign-ups are closed for this project';
  end if;
  return new;
end $$;
revoke execute on function public.block_extra_signups() from public, anon, authenticated;
drop trigger if exists block_extra_signups_trg on auth.users;
create trigger block_extra_signups_trg before insert on auth.users
for each row execute function public.block_extra_signups();
