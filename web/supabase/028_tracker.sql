-- ============================================================
-- 028 — Founder tracker (admin /admin/tracker)
--
-- NUMBERING / STATUS: this was first written as 026_tracker.sql, but migration
-- number 026 is already used by PR #115 (026_submission_details.sql), and 027
-- by PR #116 (027_lead_reply_tracking.sql). It is numbered 028 so the files
-- don't clash. It was ALREADY APPLIED to the live Supabase database
-- (project omwetnvnorwsxfahghce) on Dec 11, 2026, so it is kept here only as
-- the record of that schema. Do not re-run it against production unless asked;
-- it is additive and safe to re-run, but the live tables already exist.
--
-- WHY: the Fitting Requests tab only sees web-form leads (fitting_requests).
-- Golfer requests handled by email, shop inquiries, each shop's verification
-- pitch status, and organic traffic/rankings history had nowhere to live.
-- These five tables back the admin Tracker tab.
--
-- PRIVACY: cfd_leads holds golfer names/emails/phones. Every table here is
-- service-role only: RLS on with NO policies, and all grants revoked from
-- anon/authenticated. Only server code that has passed isAdmin() reads them
-- (createAdminClient). Never add a public policy or a public API route.
--
-- Additive only: creates new tables + indexes. Touches no existing table.
-- Seed rows (lead history contains golfer PII) are loaded directly into the
-- database, NOT committed to this public repo.
--
-- HOW TO APPLY: run in the Supabase SQL editor. Safe to re-run.
-- ============================================================

-- ── Golfer leads (email + form), one row per golfer request ──
create table if not exists public.cfd_leads (
  id                     uuid primary key default gen_random_uuid(),
  ref                    text unique,                -- short id, e.g. L01
  received_at            timestamptz not null,
  golfer_name            text not null,
  golfer_email           text,
  golfer_phone           text,
  golfer_location        text,
  request_summary        text,
  shop_id                uuid references public.shops(id) on delete set null,
  shop_name              text,
  shop_contact           text,
  rerouted_from_shop_id  uuid references public.shops(id) on delete set null,
  rerouted_from_shop_name text,
  status                 text not null default 'new'
                         check (status in ('new','intro_sent','fitting_booked','closed')),
  last_activity_on       date,
  gmail_thread_ids       text[] not null default '{}',
  source                 text not null default 'email'
                         check (source in ('email','form','other')),
  notes                  text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index if not exists cfd_leads_status_idx   on public.cfd_leads (status);
create index if not exists cfd_leads_shop_idx     on public.cfd_leads (shop_id);
create index if not exists cfd_leads_received_idx on public.cfd_leads (received_at desc);

-- ── Shop inquiries (listing / verification / correction) ──
create table if not exists public.cfd_shop_inquiries (
  id               uuid primary key default gen_random_uuid(),
  shop_id          uuid references public.shops(id) on delete set null,
  shop_name        text not null,
  contact_name     text,
  contact_email    text,
  kind             text not null
                   check (kind in ('listing','verification','correction','other')),
  summary          text,
  status           text not null default 'open'
                   check (status in ('open','waiting','resolved','declined')),
  received_at      timestamptz,
  last_activity_on date,
  gmail_thread_ids text[] not null default '{}',
  notes            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists cfd_shop_inquiries_status_idx on public.cfd_shop_inquiries (status);
create index if not exists cfd_shop_inquiries_shop_idx   on public.cfd_shop_inquiries (shop_id);

-- ── Verification pitch status per shop (BTG's outreach view) ──
-- Separate from shops.verified (a data flag) and shops.claimed_at (the site's
-- free Verified badge): this records where the pitch stands with each shop.
create table if not exists public.cfd_shop_verification (
  id            uuid primary key default gen_random_uuid(),
  shop_id       uuid unique references public.shops(id) on delete set null,
  shop_name     text not null unique,
  status        text not null default 'unknown'
                check (status in ('verified','pitched','declined','unknown','inactive')),
  do_not_pitch  boolean not null default false,
  contact_name  text,
  contact_email text,
  pitched_at    date,
  verified_at   date,
  declined_at   date,
  notes         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists cfd_shop_verification_status_idx on public.cfd_shop_verification (status);

-- ── Traffic snapshots (GSC, Bing, Vercel Analytics) ──
-- scope: 'monthly' (calendar month, possibly partial), 'rolling' (e.g. last
-- 28/30 days), or 'referrer:<engine>' for search-referred pageviews.
create table if not exists public.cfd_traffic_snapshots (
  id            uuid primary key default gen_random_uuid(),
  captured_on   date not null,
  source        text not null check (source in ('gsc','bing','vercel','openseo')),
  scope         text not null,
  period_start  date not null,
  period_end    date not null,
  clicks        integer,
  impressions   integer,
  avg_position  numeric(6,1),
  pageviews     integer,
  visitors      integer,
  notes         text,
  created_at    timestamptz not null default now(),
  unique (source, scope, period_start, period_end)
);
create index if not exists cfd_traffic_snapshots_period_idx
  on public.cfd_traffic_snapshots (source, period_start);

-- ── Keyword rankings over time ──
-- position null = not found in the checked depth (see notes).
create table if not exists public.cfd_rankings (
  id            uuid primary key default gen_random_uuid(),
  checked_on    date not null,
  keyword       text not null,
  position      numeric(6,1),
  url           text,
  source        text not null,         -- e.g. serp_google_us_desktop, gsc_28d
  search_volume integer,
  notes         text,
  created_at    timestamptz not null default now(),
  unique (checked_on, keyword, source)
);
create index if not exists cfd_rankings_keyword_idx on public.cfd_rankings (keyword, checked_on desc);

-- ── updated_at triggers (handle_updated_at from 001/004) ──
drop trigger if exists cfd_leads_updated_at on public.cfd_leads;
create trigger cfd_leads_updated_at before update on public.cfd_leads
  for each row execute function public.handle_updated_at();
drop trigger if exists cfd_shop_inquiries_updated_at on public.cfd_shop_inquiries;
create trigger cfd_shop_inquiries_updated_at before update on public.cfd_shop_inquiries
  for each row execute function public.handle_updated_at();
drop trigger if exists cfd_shop_verification_updated_at on public.cfd_shop_verification;
create trigger cfd_shop_verification_updated_at before update on public.cfd_shop_verification
  for each row execute function public.handle_updated_at();

-- ── Service-role only ──
alter table public.cfd_leads             enable row level security;
alter table public.cfd_shop_inquiries    enable row level security;
alter table public.cfd_shop_verification enable row level security;
alter table public.cfd_traffic_snapshots enable row level security;
alter table public.cfd_rankings          enable row level security;
revoke all on public.cfd_leads             from anon, authenticated;
revoke all on public.cfd_shop_inquiries    from anon, authenticated;
revoke all on public.cfd_shop_verification from anon, authenticated;
revoke all on public.cfd_traffic_snapshots from anon, authenticated;
revoke all on public.cfd_rankings          from anon, authenticated;

-- ============================================================
-- VERIFY (expect no rows):
--   select table_name, grantee from information_schema.role_table_grants
--    where table_name like 'cfd\_%' and grantee in ('anon','authenticated');
-- ROLLBACK (only with the founder's yes — drops tracker history):
--   drop table if exists public.cfd_rankings, public.cfd_traffic_snapshots,
--     public.cfd_shop_verification, public.cfd_shop_inquiries, public.cfd_leads;
-- ============================================================
