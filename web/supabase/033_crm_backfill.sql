-- 033_crm_backfill.sql — one-time CRM backfill (data only, idempotent, no golfer PII).
--
-- Runs after 032_crm. Contains no golfer names, emails or phones: leads are
-- matched by comparing stored emails inside the database, never by literals.
-- Never touches `shops`. Nothing is deleted. Safe to run twice: every update is
-- guarded by "still unset", every insert by ON CONFLICT DO NOTHING on dedupe_key.
-- The email-lead import (with golfer PII) is NOT part of this file.

-- ── 1. Link email-tracker leads to their web-form request ───────────────────
-- Same golfer email (case-insensitive) and received/created within 3 days,
-- and the match is unique on both sides.
with pairs as (
  select l.id as lead_id, f.id as fr_id
    from public.cfd_leads l
    join public.fitting_requests f
      on l.golfer_email is not null
     and lower(l.golfer_email) = lower(f.visitor_email)
     and abs(extract(epoch from (l.received_at - f.created_at))) <= 3 * 86400
),
uniq as (
  select p.* from pairs p
   where (select count(*) from pairs q where q.lead_id = p.lead_id) = 1
     and (select count(*) from pairs q where q.fr_id = p.fr_id) = 1
)
update public.cfd_leads l
   set fitting_request_id = u.fr_id
  from uniq u
 where l.id = u.lead_id
   and l.fitting_request_id is null
   and not exists (select 1 from public.cfd_leads o where o.fitting_request_id = u.fr_id);

-- ── 2. Mark internal test form requests as hidden in the CRM ────────────────
-- Two Jul 2 rows named 'TEST — …', plus the Nov 24 Windmill GOLF Center test,
-- identified by id after checking it shares the internal test sender.
update public.fitting_requests
   set crm_hidden_at = now()
 where crm_hidden_at is null
   and (shop_name ilike 'TEST%' or id = '3d00faa4-482f-43ea-8fc5-5ebb51029eb1');

-- ── 3. Link unlinked inquiry / verification rows where exactly one listing matches by name ──
-- Willowcreek Golf Academy now has a listing. Swingset has none and stays unlinked.
with inq as (
  select i.id, (select array_agg(s.id) from public.shops s
                 where lower(s.name) = lower(btrim(split_part(i.shop_name, ' (', 1)))) as ids
    from public.cfd_shop_inquiries i where i.shop_id is null
)
update public.cfd_shop_inquiries i set shop_id = inq.ids[1]
  from inq where i.id = inq.id and coalesce(array_length(inq.ids, 1), 0) = 1;

with ver as (
  select v.id, (select array_agg(s.id) from public.shops s
                 where lower(s.name) = lower(btrim(split_part(v.shop_name, ' (', 1)))) as ids
    from public.cfd_shop_verification v where v.shop_id is null
)
update public.cfd_shop_verification v set shop_id = ver.ids[1]
  from ver
 where v.id = ver.id and coalesce(array_length(ver.ids, 1), 0) = 1
   and not exists (select 1 from public.cfd_shop_verification o where o.shop_id = ver.ids[1]);

-- ── 4. Tracker rows for claimed shops that have none ───────────────────────
insert into public.cfd_shop_verification (shop_id, shop_name, status, verified_at)
select s.id, s.name || ' (' || coalesce(s.city, '?') || ', ' || coalesce(s.state_code, '?') || ')',
       'verified', (s.claimed_at at time zone 'America/New_York')::date
  from public.shops s
 where s.claimed_at is not null
   and not exists (select 1 from public.cfd_shop_verification v where v.shop_id = s.id)
   and not exists (select 1 from public.cfd_shop_verification v
                    where v.shop_name = s.name || ' (' || coalesce(s.city, '?') || ', ' || coalesce(s.state_code, '?') || ')')
on conflict do nothing;

-- ── 5. Link the approved Lakewood submission to its listing ─────────────────
with sub as (
  select b.id, (select array_agg(s.id) from public.shops s
                 where lower(s.name) like lower(split_part(b.name, '/', 1)) || '%'
                   and s.state_code = b.state_code) as ids
    from public.shop_submissions b
   where b.review_status = 'approved' and b.published_shop_id is null
     and b.name ilike 'Lakewood Golf Club%'
)
update public.shop_submissions b
   set published_shop_id = sub.ids[1], published_at = coalesce(b.published_at, now())
  from sub where b.id = sub.id and coalesce(array_length(sub.ids, 1), 0) = 1;

-- ── 6. Backfill activity events (actor 'backfill', source timestamps) ───────
-- Claims
insert into public.cfd_crm_events (occurred_at, entity_type, entity_id, shop_id, event_type, to_value, summary, actor, dedupe_key)
select c.created_at, 'claim', c.id, c.shop_id, 'claim_submitted', 'new', 'Claim submitted', 'backfill', 'backfill:claim:' || c.id || ':submitted'
  from public.shop_claims c
on conflict (dedupe_key) do nothing;

insert into public.cfd_crm_events (occurred_at, entity_type, entity_id, shop_id, event_type, from_value, to_value, summary, actor, dedupe_key)
select coalesce(s.claimed_at, c.created_at), 'claim', c.id, c.shop_id, 'claim_approved', 'new', 'approved', 'Claim approved', 'backfill', 'backfill:claim:' || c.id || ':approved'
  from public.shop_claims c left join public.shops s on s.id = c.shop_id
 where c.review_status = 'approved'
on conflict (dedupe_key) do nothing;

insert into public.cfd_crm_events (occurred_at, entity_type, entity_id, shop_id, event_type, from_value, to_value, summary, actor, dedupe_key)
select c.created_at, 'claim', c.id, c.shop_id, 'claim_rejected', 'new', 'rejected', 'Claim rejected (review date not recorded)', 'backfill', 'backfill:claim:' || c.id || ':rejected'
  from public.shop_claims c where c.review_status = 'rejected'
on conflict (dedupe_key) do nothing;

-- Shops claimed (Verified badge)
insert into public.cfd_crm_events (occurred_at, entity_type, entity_id, shop_id, event_type, to_value, summary, actor, dedupe_key)
select s.claimed_at, 'shop', s.id, s.id, 'shop_claimed', 'claimed', 'Listing claimed (Verified badge)', 'backfill', 'backfill:shop:' || s.id || ':claimed'
  from public.shops s
 where s.claimed_at is not null
   and not exists (select 1 from public.cfd_crm_events e where e.shop_id = s.id and e.event_type = 'shop_claimed')
on conflict (dedupe_key) do nothing;

-- Submissions
insert into public.cfd_crm_events (occurred_at, entity_type, entity_id, shop_id, event_type, to_value, summary, actor, dedupe_key)
select coalesce(b.created_at, now()), 'submission', b.id, b.published_shop_id, 'submission_received', 'new',
       'Submission: ' || b.name || ' (' || b.city || ', ' || b.state_code || ')', 'backfill', 'backfill:submission:' || b.id || ':received'
  from public.shop_submissions b
on conflict (dedupe_key) do nothing;

insert into public.cfd_crm_events (occurred_at, entity_type, entity_id, shop_id, event_type, from_value, to_value, summary, actor, dedupe_key)
select coalesce(b.published_at, b.created_at, now()), 'submission', b.id, b.published_shop_id, 'submission_published', 'new', 'approved',
       'Submission approved: ' || b.name, 'backfill', 'backfill:submission:' || b.id || ':approved'
  from public.shop_submissions b
 where b.review_status = 'approved'
   and not exists (select 1 from public.cfd_crm_events e where e.entity_type = 'submission' and e.entity_id = b.id and e.event_type = 'submission_published')
on conflict (dedupe_key) do nothing;

insert into public.cfd_crm_events (occurred_at, entity_type, entity_id, shop_id, event_type, from_value, to_value, summary, actor, dedupe_key)
select coalesce(b.created_at, now()), 'submission', b.id, null, 'submission_rejected', 'new', 'rejected',
       'Submission rejected (review date not recorded): ' || b.name, 'backfill', 'backfill:submission:' || b.id || ':rejected'
  from public.shop_submissions b where b.review_status = 'rejected'
on conflict (dedupe_key) do nothing;

-- Listing update requests
insert into public.cfd_crm_events (occurred_at, entity_type, entity_id, shop_id, event_type, to_value, summary, actor, dedupe_key)
select u.created_at, 'update_request', u.id, u.shop_id, 'update_requested', 'new', 'Listing update requested', 'backfill', 'backfill:update:' || u.id || ':requested'
  from public.listing_update_requests u
on conflict (dedupe_key) do nothing;

insert into public.cfd_crm_events (occurred_at, entity_type, entity_id, shop_id, event_type, from_value, to_value, summary, actor, dedupe_key)
select u.created_at, 'update_request', u.id, u.shop_id,
       case u.review_status when 'done' then 'update_done' else 'update_rejected' end, 'new', u.review_status,
       'Update request ' || u.review_status || ' (review date not recorded)', 'backfill', 'backfill:update:' || u.id || ':' || u.review_status
  from public.listing_update_requests u where u.review_status in ('done', 'rejected')
on conflict (dedupe_key) do nothing;

-- Shop inquiries
insert into public.cfd_crm_events (occurred_at, entity_type, entity_id, shop_id, event_type, to_value, summary, actor, dedupe_key)
select coalesce(i.received_at, i.created_at), 'inquiry', i.id, i.shop_id, 'inquiry_received', i.status,
       i.kind || ' inquiry: ' || i.shop_name, 'backfill', 'backfill:inquiry:' || i.id || ':received'
  from public.cfd_shop_inquiries i
on conflict (dedupe_key) do nothing;

-- Verification pitch dates
insert into public.cfd_crm_events (occurred_at, entity_type, entity_id, shop_id, event_type, to_value, summary, actor, dedupe_key)
select (v.pitched_at::timestamp at time zone 'America/New_York'), 'verification', v.id, v.shop_id, 'pitch_status_changed', 'pitched',
       'Pitched: ' || v.shop_name, 'backfill', 'backfill:verification:' || v.id || ':pitched'
  from public.cfd_shop_verification v where v.pitched_at is not null
on conflict (dedupe_key) do nothing;

insert into public.cfd_crm_events (occurred_at, entity_type, entity_id, shop_id, event_type, to_value, summary, actor, dedupe_key)
select (v.verified_at::timestamp at time zone 'America/New_York'), 'verification', v.id, v.shop_id, 'pitch_status_changed', 'verified',
       'Verified: ' || v.shop_name, 'backfill', 'backfill:verification:' || v.id || ':verified'
  from public.cfd_shop_verification v where v.verified_at is not null
on conflict (dedupe_key) do nothing;

insert into public.cfd_crm_events (occurred_at, entity_type, entity_id, shop_id, event_type, to_value, summary, actor, dedupe_key)
select (v.declined_at::timestamp at time zone 'America/New_York'), 'verification', v.id, v.shop_id, 'pitch_status_changed', 'declined',
       'Declined: ' || v.shop_name, 'backfill', 'backfill:verification:' || v.id || ':declined'
  from public.cfd_shop_verification v where v.declined_at is not null
on conflict (dedupe_key) do nothing;

-- Golfer requests: email-tracker leads and web-form requests
insert into public.cfd_crm_events (occurred_at, entity_type, entity_id, cfd_lead_id, fitting_request_id, shop_id, event_type, to_value, summary, actor, dedupe_key)
select l.received_at, 'lead', l.id, l.id, l.fitting_request_id, coalesce(l.rerouted_from_shop_id, l.shop_id), 'lead_received', null,
       'Golfer request ' || coalesce(l.ref, '') || ' received (' || l.source || ')', 'backfill', 'backfill:lead:' || l.id || ':received'
  from public.cfd_leads l
on conflict (dedupe_key) do nothing;

insert into public.cfd_crm_events (occurred_at, entity_type, entity_id, fitting_request_id, shop_id, event_type, to_value, summary, actor, dedupe_key)
select coalesce(f.created_at, now()), 'lead', f.id, f.id, f.shop_id, 'lead_received', f.status,
       'Form request for ' || coalesce(f.shop_name, 'a shop'), 'backfill', 'backfill:form:' || f.id || ':received'
  from public.fitting_requests f
 where f.crm_hidden_at is null
   and not exists (select 1 from public.cfd_leads l where l.fitting_request_id = f.id)
   and not exists (select 1 from public.cfd_crm_events e where e.fitting_request_id = f.id and e.event_type = 'lead_received')
on conflict (dedupe_key) do nothing;

insert into public.cfd_crm_events (occurred_at, entity_type, entity_id, fitting_request_id, shop_id, event_type, to_value, summary, actor, dedupe_key)
select f.notified_at, 'lead', f.id, f.id, f.shop_id, 'lead_shop_notified', null, 'Shop notified of the request', 'backfill', 'backfill:form:' || f.id || ':notified'
  from public.fitting_requests f where f.notified_at is not null and f.crm_hidden_at is null
on conflict (dedupe_key) do nothing;

-- Free request used
insert into public.cfd_crm_events (occurred_at, entity_type, entity_id, shop_id, event_type, to_value, summary, actor, dedupe_key)
select s.free_request_used_at, 'shop', s.id, s.id, 'free_request_used', null, 'Free golfer request used', 'backfill', 'backfill:shop:' || s.id || ':free_request_used'
  from public.shops s where s.free_request_used_at is not null
on conflict (dedupe_key) do nothing;
