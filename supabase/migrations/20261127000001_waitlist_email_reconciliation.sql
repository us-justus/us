-- Issue #14 follow-up: explicit admin review for interrupted waitlist sends.
--
-- PROVENANCE: this file is the exact SQL applied to staging as migration
-- version 20261127000001 (name: waitlist_email_reconciliation). The original
-- source file was absent from the branch; the statements below were recovered
-- read-only from supabase_migrations.schema_migrations.statements. Statement
-- boundaries and semicolons were restored; no SQL semantics were changed.
--
-- The review surface lists only queue metadata (never recipient addresses),
-- classifies SENDING rows as unconfirmed/interrupted, and reconciles with an
-- exact updated_at version check. It never calls the email provider.

alter table public.inside_audit_events
  drop constraint if exists inside_audit_events_action_check;

alter table public.inside_audit_events
  add constraint inside_audit_events_action_check check (action in (
    'ADMIN_LOGIN_SUCCESS',
    'ADMIN_LOGIN_FAILURE',
    'ADMIN_LOGOUT',
    'STUDENT_SUSPENDED',
    'STUDENT_RESTORED',
    'REPORT_RESOLVED',
    'FEEDBACK_REPLIED',
    'FEEDBACK_RESOLVED',
    'WAITLIST_EMAIL_QUEUE_PREPARED',
    'WAITLIST_EMAIL_SENT',
    'WAITLIST_EMAIL_RECONCILED'
  ));

create or replace function public.admin_list_waitlist_email_reconciliation(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth, extensions, pg_temp
as $$
declare
  v_result jsonb;
begin
  if p_actor_id is null or not exists (
    select 1 from public.admin_users where user_id = p_actor_id
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'queueId', q.id::text,
        'updatedAt', q.updated_at,
        'attempts', q.attempts,
        'reason', case
          when q.last_error like 'unconfirmed:%' then 'unconfirmed'
          else 'interrupted'
        end
      )
      order by q.updated_at, q.id
    ),
    '[]'::jsonb
  )
  into v_result
  from public.waitlist_email_queue q
  where q.status = 'SENDING';

  return v_result;
end;
$$;

revoke all on function public.admin_list_waitlist_email_reconciliation(uuid) from public, anon, authenticated;

grant execute on function public.admin_list_waitlist_email_reconciliation(uuid) to service_role;

create or replace function public.admin_reconcile_waitlist_email_queue(
  p_queue_id uuid,
  p_outcome text,
  p_expected_updated_at timestamptz,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth, extensions, pg_temp
as $$
declare
  v_status text;
  v_updated_at timestamptz;
begin
  if p_actor_id is null or not exists (
    select 1 from public.admin_users where user_id = p_actor_id
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_outcome is null or p_outcome not in ('sent', 'not_sent') then
    raise exception 'invalid recovery outcome' using errcode = '22000';
  end if;
  if p_queue_id is null or p_expected_updated_at is null then
    raise exception 'invalid recovery target' using errcode = '22000';
  end if;

  perform 1 from public.waitlist_email_queue where id = p_queue_id for update;

  select status, updated_at
    into v_status, v_updated_at
    from public.waitlist_email_queue
   where id = p_queue_id;
  if not found then
    raise exception 'queue row not found' using errcode = '02000';
  end if;
  if v_status <> 'SENDING' then
    return jsonb_build_object('ok', true, 'changed', false, 'status', v_status);
  end if;
  if v_updated_at <> p_expected_updated_at then
    raise exception 'row changed during review' using errcode = '40001';
  end if;

  if p_outcome = 'sent' then
    update public.waitlist_email_queue
       set status = 'SENT',
           sent_at = coalesce(sent_at, now()),
           last_error = null
     where id = p_queue_id;
    return jsonb_build_object('ok', true, 'changed', true, 'status', 'SENT');
  end if;

  update public.waitlist_email_queue
     set status = 'FAILED',
         provider_message_id = null,
         sent_at = null,
         last_error = 'temporary: recovered, not sent',
         next_attempt_at = now()
   where id = p_queue_id;
  return jsonb_build_object('ok', true, 'changed', true, 'status', 'FAILED');
end;
$$;

revoke all on function public.admin_reconcile_waitlist_email_queue(uuid, text, timestamptz, uuid) from public, anon, authenticated;

grant execute on function public.admin_reconcile_waitlist_email_queue(uuid, text, timestamptz, uuid) to service_role;
