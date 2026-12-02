create or replace function public.block_extra_signups() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Serialize concurrent requests: only the first account may be created.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('ivy_wallet_single_account_signup', 0)
  );
  if exists (select 1 from auth.users) then
    raise exception 'Sign-ups are closed for this project';
  end if;
  return new;
end $$;
revoke execute on function public.block_extra_signups() from public, anon, authenticated;
