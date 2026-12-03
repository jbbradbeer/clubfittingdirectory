-- ============================================================
-- 027 — Track lead-notification IDs and founder replies
--
-- WHY: when the founder replies to a "New fitting request" email, an
-- authenticated webhook (POST /api/leads/replied) should move that lead
-- from 'new' to 'contacted' automatically. Matching is most reliable if
-- we store the outbound email's ids, and later the Gmail thread id from
-- the first reply. A replied_at timestamp records the hand-off.
--
-- NUMBERING: 026 (PR #115, submission details) is still pending and is
-- unrelated. This file only adds columns on fitting_requests and can be
-- applied independently of 026. It is numbered 027 so it sorts after 026.
--
-- HOW TO APPLY: run in the Supabase SQL editor BEFORE deploying the
-- code that writes these columns. Safe to re-run. The live form keeps
-- working in between (the new columns are nullable).
-- ============================================================

alter table public.fitting_requests
  add column if not exists notify_message_id     text,
  add column if not exists notify_rfc_message_id text,
  add column if not exists gmail_thread_id       text,
  add column if not exists replied_at            timestamptz;

comment on column public.fitting_requests.notify_message_id is
  'Resend id of the outbound "New fitting request" email.';
comment on column public.fitting_requests.notify_rfc_message_id is
  'RFC Message-ID header we set on that email, used to match a reply.';
comment on column public.fitting_requests.gmail_thread_id is
  'Gmail thread id of the lead email, stored when a reply is recorded.';
comment on column public.fitting_requests.replied_at is
  'When the founder''s reply was recorded (status may already have moved on).';

create unique index if not exists fitting_requests_notify_message_id_idx
  on public.fitting_requests (notify_message_id)
  where notify_message_id is not null;

create unique index if not exists fitting_requests_notify_rfc_message_id_idx
  on public.fitting_requests (notify_rfc_message_id)
  where notify_rfc_message_id is not null;

create unique index if not exists fitting_requests_gmail_thread_id_idx
  on public.fitting_requests (gmail_thread_id)
  where gmail_thread_id is not null;

-- ============================================================
-- VERIFY (expect the four new columns):
--   select column_name from information_schema.columns
--    where table_schema = 'public' and table_name = 'fitting_requests'
--      and column_name in (
--        'notify_message_id','notify_rfc_message_id','gmail_thread_id','replied_at'
--      )
--    order by 1;
-- ROLLBACK:
--   alter table public.fitting_requests
--     drop column if exists notify_message_id,
--     drop column if exists notify_rfc_message_id,
--     drop column if exists gmail_thread_id,
--     drop column if exists replied_at;
-- ============================================================
