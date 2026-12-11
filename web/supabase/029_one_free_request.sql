-- ============================================================
-- 029 — One free fitting request per shop
--
-- WHY: every shop gets exactly ONE free golfer request. After that, new
-- requests are saved as 'held_payment' until the shop is on the paid
-- Featured plan; paying releases them (web/lib/leads/allowance.ts and
-- web/lib/leads/held.ts). Claiming or the free Verified badge does NOT count.
--
-- PRIVACY: shops.free_request_used_at is NOT added to the public column grant
-- from 021, so the public key can't read it. Service role only.
--
-- HOW TO APPLY: run in the Supabase SQL editor BEFORE merging the code.
-- Safe to re-run. Until it runs, the live form keeps today's behaviour.
-- ============================================================

-- 1. Per-shop allowance flag. NULL = free request still available.
alter table public.shops
  add column if not exists free_request_used_at timestamptz;

-- 1b. Public shop contact address, separate from owner_email (the verified
--     owner's). Fallback recipient for the held-request email. Left empty:
--     no backfill here. Not added to the 021 public column grant yet; grant
--     it there if the site should ever show it.
alter table public.shops
  add column if not exists contact_email text;

-- 2. Held status + when a held request was released by payment.
alter table public.fitting_requests
  add column if not exists released_at timestamptz;

-- The status check was declared inline in 007, so its name is generated.
-- Drop whichever check constrains status (not the 024 outcome check), then
-- add the named one back with the new value.
do $$
declare c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    where con.conrelid = 'public.fitting_requests'::regclass
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%status%'
      and pg_get_constraintdef(con.oid) not ilike '%outcome%'
  loop
    execute format('alter table public.fitting_requests drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.fitting_requests add constraint fitting_requests_status_check
  check (status in ('new','contacted','booked','closed','held_payment'));

create index if not exists idx_fitting_requests_held
  on public.fitting_requests (shop_id) where status = 'held_payment';

-- 3. Backfill: every request so far counts as that shop's free one.
--    a) every shop that has a row in fitting_requests (stamped with its
--       first request's time);
update public.shops s
set free_request_used_at = fr.first_at
from (
  select shop_id, min(created_at) as first_at
  from public.fitting_requests
  where shop_id is not null
  group by shop_id
) fr
where s.id = fr.shop_id
  and s.free_request_used_at is null;

--    b) shops given a manual intro (tracker cfd_leads, matched by shop_id
--       with read-only queries on 2026-12-11). Listed explicitly so this file
--       doesn't depend on the tracker table existing.
update public.shops
set free_request_used_at = now()
where free_request_used_at is null
  and id in (
    '24752313-dcd6-4d9e-bf60-be910e7a13ab', -- Golfclubtec (Hudson, NH)
    'c1a01e2c-406e-4a70-883b-0ab47f5408ae', -- Chris Cote's Performance Center (Portland, CT)
    '1f30f124-9f27-48ff-a44f-919386c10b23', -- Mk GOLF Tech (San Antonio, TX)
    'e9d5e398-3bb7-4b68-86b0-32693d6d9254', -- The GOLF Performance Center At Westhaven (Franklin, TN)
    '897a8af2-02d0-42ef-8d47-835b6c784fbf', -- PXG Scottsdale (Scottsdale, AZ)
    '9eccd64f-5261-4559-bf9d-dfcc94f326cf', -- Sportsplex At Turning Stone (Verona, NY)
    '10c1b371-1d26-4ee0-8c06-935e768d8d99', -- Barton Creek Fitting Studio (Austin, TX)
    'cd04a31c-872f-4bf0-b3f7-bac1886750f9', -- True Spec Golf - Jupiter (Jupiter, FL)
    'cf94fb27-3dc5-40cf-8293-9d08f4666a88', -- Haggin Oaks Golf Super Shop (Sacramento, CA)
    'dfcc8ffb-e30b-433e-9436-823080bf8de0', -- Carl Beaman GOLF Shop (Cape Carteret, NC)
    'de4842eb-d375-4dc5-9910-a3ff860ab189', -- Golf Mart - Seaside (Seaside, CA): tracker L05, rerouted here
    '99fe0034-3082-4b20-99b3-ee19bb1edca4'  -- Urban GOLF Performance (Carmel, CA): L05's original shop
  );

-- Verify:
--   select count(*) from public.shops where free_request_used_at is not null;  -- expect 13
--   select status, count(*) from public.fitting_requests group by status;
