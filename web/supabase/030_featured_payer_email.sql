-- ============================================================
-- 030 — Who paid for Featured (for review)
--
-- WHY: the one-click Featured pay link (/onboard/featured/<token>) lets
-- someone pay for a shop that hasn't been claimed. Paying activates Featured
-- and releases the shop's held requests, but it does NOT claim the listing or
-- make the payer the owner. The payer's checkout email is recorded here so the
-- founder can review who paid; it is never used to deliver golfer details.
--
-- PRIVACY: neither column is in the public column grant from 021, so the
-- public key can't read them. Service role only (admin allowance table).
--
-- HOW TO APPLY: run in the Supabase SQL editor BEFORE merging the code that
-- uses it. Safe to re-run. Until it runs, payments still work; the payer just
-- isn't recorded.
-- ============================================================

alter table public.shops
  add column if not exists featured_payer_email text,
  add column if not exists featured_payer_at    timestamptz;
