-- Issue #14 follow-up: bound and clean up inside-session revocations.
--
-- The logout route now verifies the signed cookie + live admin session
-- before writing, derives the retention expiry server-side, and caps it at
-- the 12-hour session TTL. This migration adds the database-side guarantees:
--   - reject non-service-role callers (unchanged);
--   - reject a missing/past expiry;
--   - cap retention at 12 hours even if a caller passes a longer value;
--   - purge expired rows on every revocation so the table stays bounded;
--   - index expires_at so the purge is cheap;
--   - remove the authenticated EXECUTE oracle on is_inside_session_revoked
--     (the server checks it with the service-role client);
--   - drop the unused inside_admin_actor_ok helper.

create index if not exists inside_session_revocations_expires_at_idx
  on public.inside_session_revocations (expires_at);

create or replace function public.revoke_inside_session(
  p_token text,
  p_expires_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $$
declare
  v_expires_at timestamptz;
begin
  if auth.role() is distinct from 'service_role'
     or p_token is null
     or p_expires_at is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Never trust a client-supplied retention horizon. The route already
  -- caps at the signed cookie expiry; this is defense in depth.
  v_expires_at := least(p_expires_at, now() + interval '12 hours');
  if v_expires_at <= now() then
    raise exception 'invalid session expiry' using errcode = '22000';
  end if;

  -- Retention strategy: expired rows can never revoke a live session, so
  -- purging them on every write keeps the table bounded without a worker.
  delete from public.inside_session_revocations
   where expires_at <= now();

  insert into public.inside_session_revocations(token_hash, expires_at)
  values (encode(extensions.digest(p_token, 'sha256'), 'hex'), v_expires_at)
  on conflict (token_hash) do update set expires_at = excluded.expires_at;
end;
$$;

revoke all on function public.revoke_inside_session(text, timestamptz) from public, anon, authenticated;
grant execute on function public.revoke_inside_session(text, timestamptz) to service_role;

create or replace function public.is_inside_session_revoked(p_token text)
returns boolean
language sql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $$
  select exists (
    select 1 from public.inside_session_revocations
    where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
      and expires_at > now()
  );
$$;

-- The raw cookie is a bearer token. Only the server-side gate needs this
-- boolean, so authenticated clients must not be able to probe arbitrary
-- token hashes.
revoke all on function public.is_inside_session_revoked(text) from public, anon, authenticated;
grant execute on function public.is_inside_session_revoked(text) to service_role;

drop function if exists public.inside_admin_actor_ok(uuid);
