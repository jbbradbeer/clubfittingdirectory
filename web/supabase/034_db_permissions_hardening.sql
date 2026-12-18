-- ============================================================
-- 034_db_permissions_hardening.sql
-- Club Fitting Directory: security audit permission fixes (Dec 17, 2026)
-- Approved by BTG, Dec 17, 2026, 10:22 AM ET ("Yes, apply all the permission fixes").
--
-- Audit fixes applied here: 1, 2, 3 (role postgres only), 4, 6.
-- NOT applied: audit fix 5 (revalidation secret), and anything else in the audit.
-- Permission changes only: no data rows are updated or deleted.
-- 032 is the CRM migration; 033 is left free for the CRM backfill.
-- Does not touch the CRM objects (cfd_crm_*).
-- ============================================================

-- Fix 1: claims and update requests
-- anon/authenticated may INSERT only the columns the site forms send.
--   /api/claim-shop     inserts: shop_id, claimant_name, claimant_role,
--                       claimant_email, claimant_phone, message, source
--   /api/update-request inserts: shop_id, requester_name, requester_email,
--                       payload, message
-- Both routes use the anon key. id (gen_random_uuid), created_at (now()),
-- review_status ('new') and the source/payload defaults are filled by the DB,
-- so they need no INSERT grant. The other writer of listing_update_requests
-- (claim approval, lib/moderation/apply.ts) uses the service role.
revoke insert on public.shop_claims from anon, authenticated;
grant insert (shop_id, claimant_name, claimant_role, claimant_email, claimant_phone, message, source)
  on public.shop_claims to anon, authenticated;

revoke insert on public.listing_update_requests from anon, authenticated;
grant insert (shop_id, requester_name, requester_email, payload, message)
  on public.listing_update_requests to anon, authenticated;

-- Defense in depth: new rows from the public must be status 'new'.
alter policy "Public can claim a shop" on public.shop_claims
  with check (review_status = 'new');
alter policy "Public can request listing updates" on public.listing_update_requests
  with check (review_status = 'new');

-- Fix 2: shops writes
-- Every write to shops in the app (admin, moderation, portal owner edits,
-- Stripe webhook, cron, lead relay) uses the service role. Public reads are
-- column-level SELECT and are kept.
revoke insert, update, delete, truncate, references, trigger on public.shops from anon, authenticated;

-- Fix 3: default privileges in public
-- Role postgres (the role migrations run as). The same change for role
-- supabase_admin is NOT permitted from postgres ("permission denied to
-- change default privileges"), so objects created by supabase_admin in
-- public still get the old defaults. New migrations should keep adding
-- explicit "revoke all ... from anon, authenticated", as 032 does.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;

-- Fix 4: spatial_ref_sys (PostGIS)
-- Owned by supabase_admin. postgres holds these privileges without grant
-- option, so this REVOKE is a silent no-op when run as postgres (checked in
-- a rolled-back transaction on Dec 17, 2026). Kept so the intent is recorded;
-- it takes effect only if run by supabase_admin.
revoke insert, update, delete, truncate on public.spatial_ref_sys from anon, authenticated;

-- Fix 6 (audit L2): write grants on the facts views
revoke insert, update, delete, truncate on public.listing_current_facts, public.listing_facts_published from anon, authenticated;
