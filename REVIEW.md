# Review instructions

Failure in this repo means any of these. Each is always Important:

- A golfer's personal details (name, email, fitting request) become visible to anyone but an admin, or end up in the repo, logs or client code.
- A real Stripe charge happens outside a golfer or shop choosing to pay, for example a test checkout against the live keys.
- A change breaks the live site after deploy: pages error, shops disappear, or the sitemap or robots rules change unintentionally.
- Live database data or schema changes without JB's approval, including a migration that runs on deploy.

- A claim about behavior needs a file and a line as evidence.
- If a bug is part of a pattern, say so, so every case gets fixed.
- When permissions, row-level security or admin routes change, check that anon and signed-in users still can't read CRM or golfer tables.
- Skip lockfiles, generated code, and anything CI already checks.
- Style and naming are a Nit. Report five of those at most.
