-- Issue #14 follow-up: explicit delivery-lease ownership for feedback replies.
--
-- The recovery path must never treat a live in-flight send as an admin
-- decision. Each feedback claim now carries a server-set delivery lease
-- (SENDING -> lease_expires_at); recovery can only act on SENDING claims
-- whose lease has expired, or on UNCONFIRMED claims.

alter table public.feedback_reply_attempts
  add column if not exists lease_expires_at timestamptz;

update public.feedback_reply_attempts
   set lease_expires_at = now() + interval '10 minutes'
 where state = 'SENDING'
   and lease_expires_at is null;

create or replace function public.admin_claim_feedback_reply(
  p_feedback_id uuid,
  p_claim_token uuid,
  p_reply_body text,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth, extensions, pg_temp
as $$
declare
  v_status text;
  v_existing_reply text;
  v_state text;
  v_rows int;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_feedback_id is null or p_claim_token is null or p_actor_id is null then
    raise exception 'feedback, claim, and actor are required' using errcode = '22000';
  end if;
  if p_reply_body is null
     or char_length(btrim(p_reply_body)) not between 1 and 2000 then
    raise exception 'invalid reply body' using errcode = '22000';
  end if;
  if not exists (select 1 from public.admin_users where user_id = p_actor_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select status, admin_reply into v_status, v_existing_reply
    from public.feedback
   where id = p_feedback_id
   for update;
  if not found then
    raise exception 'feedback not found' using errcode = '02000';
  end if;
  if v_status <> 'OPEN' then
    return jsonb_build_object('ok', false, 'reason', 'resolved');
  end if;
  if v_existing_reply is not null then
    return jsonb_build_object('ok', false, 'reason', 'already_replied');
  end if;

  insert into public.feedback_reply_attempts (
    feedback_id, claim_token, state, reply_body, replied_by,
    claimed_at, settled_at, provider_message_id, last_error, lease_expires_at
  ) values (
    p_feedback_id, p_claim_token, 'SENDING', btrim(p_reply_body), p_actor_id,
    now(), null, null, null, now() + interval '10 minutes'
  )
  on conflict (feedback_id) do update
    set claim_token = excluded.claim_token,
        state = 'SENDING',
        reply_body = excluded.reply_body,
        replied_by = excluded.replied_by,
        claimed_at = now(),
        settled_at = null,
        provider_message_id = null,
        last_error = null,
        lease_expires_at = now() + interval '10 minutes'
    where public.feedback_reply_attempts.state = 'RELEASED';

  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    select state into v_state
      from public.feedback_reply_attempts
     where feedback_id = p_feedback_id;
    return jsonb_build_object(
      'ok', false,
      'reason', case when v_state = 'SENT' then 'already_replied' else 'in_progress' end
    );
  end if;

  return jsonb_build_object('ok', true, 'state', 'SENDING');
end;
$$;

revoke all on function public.admin_claim_feedback_reply(uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.admin_claim_feedback_reply(uuid, uuid, text, uuid) to service_role;

create or replace function public.admin_finalize_feedback_reply(
  p_feedback_id uuid,
  p_claim_token uuid,
  p_provider_message_id text,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth, extensions, pg_temp
as $$
declare
  v_body text;
  v_by uuid;
  v_state text;
  v_provider text;
begin
  if not exists (select 1 from public.admin_users where user_id = p_actor_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_feedback_id is null or p_claim_token is null then
    raise exception 'feedback and claim are required' using errcode = '22000';
  end if;

  perform 1 from public.feedback where id = p_feedback_id for update;

  update public.feedback_reply_attempts
     set state = 'SENT',
         settled_at = now(),
         provider_message_id = nullif(btrim(coalesce(p_provider_message_id, '')), ''),
         last_error = null,
         lease_expires_at = null
   where feedback_id = p_feedback_id
     and claim_token = p_claim_token
     and state = 'SENDING'
  returning reply_body, replied_by into v_body, v_by;

  if not found then
    select state into v_state
      from public.feedback_reply_attempts
     where feedback_id = p_feedback_id;
    return jsonb_build_object('ok', false, 'reason', coalesce(v_state, 'missing'));
  end if;

  update public.feedback
     set admin_reply = v_body,
         replied_at = now(),
         replied_by = v_by,
         brevo_message_id = nullif(btrim(coalesce(p_provider_message_id, '')), '')
   where id = p_feedback_id;

  return jsonb_build_object('ok', true, 'state', 'SENT');
end;
$$;

revoke all on function public.admin_finalize_feedback_reply(uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.admin_finalize_feedback_reply(uuid, uuid, text, uuid) to service_role;

create or replace function public.admin_settle_feedback_reply_claim(
  p_feedback_id uuid,
  p_claim_token uuid,
  p_state text,
  p_last_error text,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth, extensions, pg_temp
as $$
begin
  if not exists (select 1 from public.admin_users where user_id = p_actor_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_state is null or p_state not in ('RELEASED', 'UNCONFIRMED') then
    raise exception 'invalid settlement state' using errcode = '22000';
  end if;

  update public.feedback_reply_attempts
     set state = p_state,
         settled_at = now(),
         last_error = left(nullif(btrim(coalesce(p_last_error, '')), ''), 500),
         lease_expires_at = null
   where feedback_id = p_feedback_id
     and claim_token = p_claim_token
     and state = 'SENDING';

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'claim_lost');
  end if;
  return jsonb_build_object('ok', true, 'state', p_state);
end;
$$;

revoke all on function public.admin_settle_feedback_reply_claim(uuid, uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.admin_settle_feedback_reply_claim(uuid, uuid, text, text, uuid) to service_role;

create or replace function public.admin_recover_feedback_reply(
  p_feedback_id uuid,
  p_outcome text,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth, extensions, pg_temp
as $$
declare
  v_state text;
  v_body text;
  v_by uuid;
  v_provider text;
begin
  if not exists (select 1 from public.admin_users where user_id = p_actor_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_outcome is null or p_outcome not in ('sent', 'not_sent') then
    raise exception 'invalid recovery outcome' using errcode = '22000';
  end if;

  perform 1 from public.feedback where id = p_feedback_id for update;

  select state, reply_body, replied_by, provider_message_id
    into v_state, v_body, v_by, v_provider
    from public.feedback_reply_attempts
   where feedback_id = p_feedback_id
   for update;
  if not found then
    raise exception 'reply attempt not found' using errcode = '02000';
  end if;
  if v_state in ('SENT', 'RELEASED') then
    return jsonb_build_object('ok', true, 'state', v_state, 'changed', false);
  end if;

  if v_state = 'SENDING' then
    -- A live delivery lease must expire before an admin may decide.
    if exists (
      select 1
        from public.feedback_reply_attempts
       where feedback_id = p_feedback_id
         and state = 'SENDING'
         and lease_expires_at is not null
         and lease_expires_at > now()
    ) then
      return jsonb_build_object('ok', false, 'reason', 'in_progress', 'state', 'SENDING');
    end if;
  end if;

  if p_outcome = 'not_sent' then
    update public.feedback_reply_attempts
       set state = 'RELEASED',
           settled_at = now(),
           last_error = 'recovered: not sent',
           lease_expires_at = null
     where feedback_id = p_feedback_id;
    return jsonb_build_object('ok', true, 'state', 'RELEASED', 'changed', true);
  end if;

  update public.feedback_reply_attempts
     set state = 'SENT',
         settled_at = now(),
         last_error = null,
         lease_expires_at = null
   where feedback_id = p_feedback_id;

  update public.feedback
     set admin_reply = v_body,
         replied_at = now(),
         replied_by = v_by,
         brevo_message_id = v_provider
   where id = p_feedback_id;

  return jsonb_build_object('ok', true, 'state', 'SENT', 'changed', true);
end;
$$;

revoke all on function public.admin_recover_feedback_reply(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.admin_recover_feedback_reply(uuid, text, uuid) to service_role;
