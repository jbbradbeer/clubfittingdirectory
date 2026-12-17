-- 032_crm.sql — CRM for the admin Tracker tab (schema + automatic activity logging).
--
-- ADDITIVE ONLY. Nothing existing is updated, deleted, dropped or changed:
--   * three new NULLABLE columns (cfd_leads x3, fitting_requests x1)
--   * two new private tables (cfd_crm_events, cfd_crm_notes)
--   * new trigger functions + triggers that only INSERT log rows
--     (one exception, approved by BTG Dec 17: when a shop's claimed_at goes
--     from null to set, the tracker row in cfd_shop_verification is marked
--     verified — tracker status only, never `shops`).
-- Every trigger body is wrapped in BEGIN … EXCEPTION WHEN OTHERS so a logging
-- failure can never block a claim, submission, update request or fitting request.
-- Idempotent: safe to run twice. No PII in this file.

-- ── 1. New nullable columns ─────────────────────────────────────────────────
alter table public.cfd_leads
  add column if not exists fitting_request_id uuid unique references public.fitting_requests(id) on delete set null,
  add column if not exists closed_reason text check (closed_reason in ('completed','cold','rerouted','spam_or_test','other')),
  add column if not exists hidden_at timestamptz;          -- tests / hidden from default views; never a delete

alter table public.fitting_requests
  add column if not exists crm_hidden_at timestamptz;      -- marks test form requests in the CRM

-- ── 2. Append-only activity log ────────────────────────────────────────────
create table if not exists public.cfd_crm_events (
  id                 uuid primary key default gen_random_uuid(),
  occurred_at        timestamptz not null default now(),
  entity_type        text not null check (entity_type in ('lead','shop','claim','submission','update_request','inquiry','verification')),
  entity_id          uuid,
  cfd_lead_id        uuid references public.cfd_leads(id) on delete set null,
  fitting_request_id uuid references public.fitting_requests(id) on delete set null,
  shop_id            uuid references public.shops(id) on delete set null,
  event_type         text not null,
  from_value         text,
  to_value           text,
  summary            text,      -- short label only; never email bodies or golfer message text
  actor              text not null default 'system' check (actor in ('admin','site','system','backfill','bot')),
  dedupe_key         text unique,
  created_at         timestamptz not null default now()
);
create index if not exists cfd_crm_events_shop_idx on public.cfd_crm_events (shop_id, occurred_at desc);
create index if not exists cfd_crm_events_lead_idx on public.cfd_crm_events (cfd_lead_id, occurred_at desc);
create index if not exists cfd_crm_events_fr_idx   on public.cfd_crm_events (fitting_request_id, occurred_at desc);
create index if not exists cfd_crm_events_time_idx on public.cfd_crm_events (occurred_at desc);

-- ── 3. Notes (append-only; an edit is a new row that supersedes the old one) ─
create table if not exists public.cfd_crm_notes (
  id                 uuid primary key default gen_random_uuid(),
  shop_id            uuid references public.shops(id) on delete set null,
  cfd_lead_id        uuid references public.cfd_leads(id) on delete set null,
  fitting_request_id uuid references public.fitting_requests(id) on delete set null,
  inquiry_id         uuid references public.cfd_shop_inquiries(id) on delete set null,
  body               text not null check (length(body) between 1 and 4000),
  author             text not null default 'admin',
  supersedes         uuid references public.cfd_crm_notes(id),
  created_at         timestamptz not null default now(),
  check (shop_id is not null or cfd_lead_id is not null or fitting_request_id is not null or inquiry_id is not null)
);
create index if not exists cfd_crm_notes_shop_idx on public.cfd_crm_notes (shop_id, created_at desc);
create index if not exists cfd_crm_notes_lead_idx on public.cfd_crm_notes (cfd_lead_id, created_at desc);
create index if not exists cfd_crm_notes_fr_idx   on public.cfd_crm_notes (fitting_request_id, created_at desc);

-- Private like the other cfd_ tables: RLS on, no policies, no anon/authenticated access.
-- The public schema's default privileges grant anon/authenticated ALL on new
-- tables, sequences and functions, so every object this file creates is revoked
-- explicitly below (tables here, functions in §5). No sequences are created
-- (uuid keys). The CRM is read and written only by the service role, server-side.
alter table public.cfd_crm_events enable row level security;
alter table public.cfd_crm_notes  enable row level security;
revoke all on public.cfd_crm_events from anon, authenticated;
revoke all on public.cfd_crm_notes  from anon, authenticated;

-- ── 4. Logging helper (never raises) ───────────────────────────────────────
create or replace function public.cfd_crm_log(
  p_entity_type text, p_entity_id uuid, p_event_type text,
  p_shop_id uuid default null, p_fitting_request_id uuid default null, p_cfd_lead_id uuid default null,
  p_from text default null, p_to text default null, p_summary text default null, p_actor text default 'system'
) returns void
language plpgsql security definer set search_path = public as $$
begin
  begin
    insert into public.cfd_crm_events
      (entity_type, entity_id, event_type, shop_id, fitting_request_id, cfd_lead_id, from_value, to_value, summary, actor)
    values
      (p_entity_type, p_entity_id, p_event_type, p_shop_id, p_fitting_request_id, p_cfd_lead_id, p_from, p_to, left(p_summary, 200), p_actor);
  exception when others then
    raise warning 'cfd_crm_log(%) failed: %', p_event_type, sqlerrm;
  end;
end $$;

-- ── 5. Trigger functions (each wrapped; AFTER triggers, return value ignored) ─

-- fitting_requests: new form request, and form status/outcome changes.
create or replace function public.cfd_crm_trg_fitting_requests() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if tg_op = 'INSERT' then
      perform public.cfd_crm_log('lead', new.id, 'lead_received', new.shop_id, new.id, null,
        null, new.status, 'Form request for ' || coalesce(new.shop_name, 'a shop'), 'site');
    elsif tg_op = 'UPDATE' then
      if new.status is distinct from old.status then
        perform public.cfd_crm_log('lead', new.id, 'lead_form_status_changed', new.shop_id, new.id, null,
          old.status, new.status, 'Form status changed', 'system');
      end if;
      if new.outcome is distinct from old.outcome then
        perform public.cfd_crm_log('lead', new.id, 'lead_form_outcome_changed', new.shop_id, new.id, null,
          old.outcome, new.outcome, 'Form outcome changed', 'system');
      end if;
    end if;
  exception when others then
    raise warning 'cfd_crm_trg_fitting_requests failed: %', sqlerrm;
  end;
  return null;
end $$;

-- shop_claims: submitted, approved, rejected.
create or replace function public.cfd_crm_trg_shop_claims() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if tg_op = 'INSERT' then
      perform public.cfd_crm_log('claim', new.id, 'claim_submitted', new.shop_id, null, null,
        null, new.review_status, 'Claim submitted', 'site');
    elsif tg_op = 'UPDATE' and new.review_status is distinct from old.review_status then
      perform public.cfd_crm_log('claim', new.id,
        case new.review_status when 'approved' then 'claim_approved' when 'rejected' then 'claim_rejected' else 'claim_status_changed' end,
        new.shop_id, null, null, old.review_status, new.review_status, 'Claim ' || new.review_status, 'system');
    end if;
  exception when others then
    raise warning 'cfd_crm_trg_shop_claims failed: %', sqlerrm;
  end;
  return null;
end $$;

-- shops: claimed_at null -> set. Logs shop_claimed and marks the tracker row verified.
create or replace function public.cfd_crm_trg_shop_claimed() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_row public.cfd_shop_verification%rowtype;
begin
  begin
    perform public.cfd_crm_log('shop', new.id, 'shop_claimed', new.id, null, null,
      null, 'claimed', 'Listing claimed (Verified badge)', 'system');

    begin
      select * into v_row from public.cfd_shop_verification where shop_id = new.id;
      if found then
        if v_row.do_not_pitch then
          -- Never silently change a do-not-pitch row: leave it and log why.
          perform public.cfd_crm_log('verification', v_row.id, 'verification_not_updated', new.id, null, null,
            v_row.status, v_row.status, 'Claimed, but tracker row is do-not-pitch; left unchanged', 'system');
        elsif v_row.status <> 'verified' or v_row.verified_at is null then
          update public.cfd_shop_verification
             set status = 'verified', verified_at = coalesce(verified_at, new.claimed_at::date)
           where id = v_row.id;
          perform public.cfd_crm_log('verification', v_row.id, 'pitch_status_changed', new.id, null, null,
            v_row.status, 'verified', 'Tracker marked verified on claim', 'system');
        end if;
      else
        insert into public.cfd_shop_verification (shop_id, shop_name, status, verified_at)
        values (new.id, new.name || ' (' || coalesce(new.city, '?') || ', ' || coalesce(new.state_code, '?') || ')',
                'verified', new.claimed_at::date);
        perform public.cfd_crm_log('verification', new.id, 'pitch_status_changed', new.id, null, null,
          null, 'verified', 'Tracker row created on claim', 'system');
      end if;
    exception when others then
      raise warning 'cfd_crm_trg_shop_claimed tracker upsert failed: %', sqlerrm;
    end;
  exception when others then
    raise warning 'cfd_crm_trg_shop_claimed failed: %', sqlerrm;
  end;
  return null;
end $$;

-- shop_submissions: received, published, rejected.
create or replace function public.cfd_crm_trg_shop_submissions() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if tg_op = 'INSERT' then
      perform public.cfd_crm_log('submission', new.id, 'submission_received', new.published_shop_id, null, null,
        null, new.review_status, 'Submission: ' || new.name || ' (' || new.city || ', ' || new.state_code || ')', 'site');
    elsif tg_op = 'UPDATE' then
      if new.review_status is distinct from old.review_status then
        perform public.cfd_crm_log('submission', new.id,
          case new.review_status when 'approved' then 'submission_published' when 'rejected' then 'submission_rejected' else 'submission_status_changed' end,
          new.published_shop_id, null, null, old.review_status, new.review_status, 'Submission ' || new.review_status || ': ' || new.name, 'system');
      elsif new.published_shop_id is distinct from old.published_shop_id and new.published_shop_id is not null then
        perform public.cfd_crm_log('submission', new.id, 'submission_published', new.published_shop_id, null, null,
          null, 'linked', 'Submission linked to listing: ' || new.name, 'system');
      end if;
    end if;
  exception when others then
    raise warning 'cfd_crm_trg_shop_submissions failed: %', sqlerrm;
  end;
  return null;
end $$;

-- listing_update_requests: requested, done, rejected.
create or replace function public.cfd_crm_trg_update_requests() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if tg_op = 'INSERT' then
      perform public.cfd_crm_log('update_request', new.id, 'update_requested', new.shop_id, null, null,
        null, new.review_status, 'Listing update requested', 'site');
    elsif tg_op = 'UPDATE' and new.review_status is distinct from old.review_status then
      perform public.cfd_crm_log('update_request', new.id,
        case new.review_status when 'done' then 'update_done' when 'rejected' then 'update_rejected' else 'update_status_changed' end,
        new.shop_id, null, null, old.review_status, new.review_status, 'Update request ' || new.review_status, 'system');
    end if;
  exception when others then
    raise warning 'cfd_crm_trg_update_requests failed: %', sqlerrm;
  end;
  return null;
end $$;

-- cfd_leads: stage or matched-shop changes (bot or hand edits). Skips a change
-- the CRM admin action already logged in the last 2 minutes, to avoid doubles.
create or replace function public.cfd_crm_trg_cfd_leads() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.status is distinct from old.status and not exists (
         select 1 from public.cfd_crm_events e
          where e.cfd_lead_id = new.id and e.event_type = 'lead_stage_changed' and e.actor = 'admin'
            and e.to_value = new.status and e.occurred_at > now() - interval '2 minutes') then
      perform public.cfd_crm_log('lead', new.id, 'lead_stage_changed', new.shop_id, new.fitting_request_id, new.id,
        old.status, new.status, 'Stage changed', 'system');
    end if;
    if new.shop_id is distinct from old.shop_id and not exists (
         select 1 from public.cfd_crm_events e
          where e.cfd_lead_id = new.id and e.event_type = 'lead_rerouted' and e.actor = 'admin'
            and e.to_value = new.shop_id::text and e.occurred_at > now() - interval '2 minutes') then
      perform public.cfd_crm_log('lead', new.id, 'lead_rerouted', new.shop_id, new.fitting_request_id, new.id,
        old.shop_id::text, new.shop_id::text, 'Matched shop changed', 'system');
    end if;
  exception when others then
    raise warning 'cfd_crm_trg_cfd_leads failed: %', sqlerrm;
  end;
  return null;
end $$;

-- Functions are for triggers only.
revoke all on function public.cfd_crm_log(text, uuid, text, uuid, uuid, uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.cfd_crm_trg_fitting_requests() from public, anon, authenticated;
revoke all on function public.cfd_crm_trg_shop_claims()      from public, anon, authenticated;
revoke all on function public.cfd_crm_trg_shop_claimed()     from public, anon, authenticated;
revoke all on function public.cfd_crm_trg_shop_submissions() from public, anon, authenticated;
revoke all on function public.cfd_crm_trg_update_requests()  from public, anon, authenticated;
revoke all on function public.cfd_crm_trg_cfd_leads()        from public, anon, authenticated;

-- ── 6. Triggers (CREATE OR REPLACE TRIGGER: idempotent, no drops) ───────────
create or replace trigger cfd_crm_fitting_requests_ins
  after insert on public.fitting_requests
  for each row execute function public.cfd_crm_trg_fitting_requests();
create or replace trigger cfd_crm_fitting_requests_upd
  after update of status, outcome on public.fitting_requests
  for each row execute function public.cfd_crm_trg_fitting_requests();

create or replace trigger cfd_crm_shop_claims_ins
  after insert on public.shop_claims
  for each row execute function public.cfd_crm_trg_shop_claims();
create or replace trigger cfd_crm_shop_claims_upd
  after update of review_status on public.shop_claims
  for each row execute function public.cfd_crm_trg_shop_claims();

-- Only fires on the null -> set transition; independent of shops_revalidate_webhook.
create or replace trigger cfd_crm_shops_claimed
  after update of claimed_at on public.shops
  for each row when (old.claimed_at is null and new.claimed_at is not null)
  execute function public.cfd_crm_trg_shop_claimed();

create or replace trigger cfd_crm_shop_submissions_ins
  after insert on public.shop_submissions
  for each row execute function public.cfd_crm_trg_shop_submissions();
create or replace trigger cfd_crm_shop_submissions_upd
  after update of review_status, published_shop_id on public.shop_submissions
  for each row execute function public.cfd_crm_trg_shop_submissions();

create or replace trigger cfd_crm_update_requests_ins
  after insert on public.listing_update_requests
  for each row execute function public.cfd_crm_trg_update_requests();
create or replace trigger cfd_crm_update_requests_upd
  after update of review_status on public.listing_update_requests
  for each row execute function public.cfd_crm_trg_update_requests();

create or replace trigger cfd_crm_cfd_leads_upd
  after update of status, shop_id on public.cfd_leads
  for each row execute function public.cfd_crm_trg_cfd_leads();
