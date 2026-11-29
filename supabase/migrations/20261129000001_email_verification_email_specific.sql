-- Issue #14 correction: email verification must be email-specific.
--
-- Migration 20261127000002_auth_verified_email_backfill.sql is already
-- applied to staging and stays immutable. Its predicate used
-- `confirmed_at`, which Supabase Auth generates as
-- LEAST(email_confirmed_at, phone_confirmed_at). A phone-confirmed but
-- email-unconfirmed user could therefore be recorded as email-verified.
--
-- This forward-only migration:
--   1. clears verification timestamps that are not backed by
--      auth.users.email_confirmed_at for the same address;
--   2. requires verification_records.email_verified_at in the waitlist
--      audience, so an email-shaped string alone is never enough.
--
-- No table, column, RLS, or grant change is introduced.

update public.verification_records v
   set email_verified_at = null
  from auth.users u
 where u.id = v.user_id
   and u.email is not null
   and lower(btrim(v.email)) = lower(btrim(u.email))
   and u.email_confirmed_at is null
   and v.email_verified_at is not null;

create or replace function public.waitlist_email_eligible_students()
returns table (
  user_id uuid,
  username text,
  nickname text,
  usn text,
  spot integer,
  email text
)
language sql
stable
set search_path = public, pg_temp
as $$
  select
    p.user_id,
    p.username,
    p.nickname,
    v.usn,
    p.spot,
    lower(btrim(v.email)) as email
  from public.profiles p
  join public.verification_records v on v.user_id = p.user_id
  where p.is_active is distinct from false
    and exists (
      select 1
      from public.profile_photos ph
      where ph.profile_id = p.id
    )
    and v.email is not null
    and btrim(v.email) <> ''
    and char_length(btrim(v.email)) <= 254
    and lower(btrim(v.email)) ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    and lower(btrim(v.email)) not like 'u-%@us.signin.invalid'
    and v.email_verified_at is not null
$$;

revoke all on function public.waitlist_email_eligible_students() from public;
revoke all on function public.waitlist_email_eligible_students() from anon;
revoke all on function public.waitlist_email_eligible_students() from authenticated;

comment on function public.waitlist_email_eligible_students() is
  'Private waitlist audience: one row per active, photo-complete profile with a valid external email that Supabase Auth has actually confirmed. Shared emails remain separate students.';
