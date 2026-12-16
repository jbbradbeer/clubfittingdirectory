-- ============================================================
-- 031 — Drop the duplicate revalidation webhook on public.shops
--
-- WHY: public.shops had two webhooks calling POST
-- https://clubfittingdirectory.com/api/revalidate on every insert, update
-- and delete:
--   shops_revalidate_webhook  — from 010, current secret, returns 200
--   "revalidate-shop-pages"   — created earlier in the Supabase dashboard,
--                               old secret, returns 401 Unauthorized
-- The two are the same except for the secret (and the header spelling
-- "Content-type" vs "Content-Type", which HTTP treats the same). Every
-- shops change sent a second, failing call.
--
-- KEEP: shops_revalidate_webhook, unchanged.
-- FUNCTION: both triggers use the shared supabase_functions.http_request(),
-- which shops_revalidate_webhook still needs, so the function stays.
--
-- HOW TO APPLY: run in the Supabase SQL editor. Safe to re-run.
-- To undo: recreate the webhook in Database → Webhooks (not recommended).
-- ============================================================

drop trigger if exists "revalidate-shop-pages" on public.shops;

-- Verify (expect exactly one row: shops_revalidate_webhook):
--   select tgname from pg_trigger
--   where tgrelid = 'public.shops'::regclass and not tgisinternal
--     and pg_get_triggerdef(oid) ilike '%revalidate%';
