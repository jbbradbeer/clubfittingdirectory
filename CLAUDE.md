# Club Fitting Directory

A directory of golf club fitting shops across the US. Next.js and Supabase, hosted on Vercel. JB is not a developer, so explain changes in plain English.

## Where things are

- The website lives in `web/`. Run app commands from there.
- Database migrations live in `web/supabase/`. Design guidance is in `.claude/skills/frontend-design/SKILL.md`.

## Checks

Before calling work done, run the checks and show their output:

```
./scripts/check.sh
```

That runs, from `web/`: `npm run typecheck && npm run lint && npm test && npm run build`. CI runs the same four checks on every PR.

## Hard rules

- Golfer details (names, emails, fitting requests) stay admin-only and never go in the repo, commits, PRs or logs, because they are personal data we can't take back once published.
- Never test Stripe checkout. Previews use the live Stripe keys, so a test checkout is a real charge.
- Preview deployments share production's Stripe keys, Resend key and database. Treat anything a preview writes or sends as live.
- Don't apply migrations or write live database data without JB's explicit yes, because those writes hit the live site's data.
- Don't push to main, merge, or deploy to production without JB's explicit yes.
- Claude never sends email. Outreach emails are drafted for JB, and he sends them himself.
- Work on a branch in its own worktree, and open a PR for JB to review.

## Review

`REVIEW.md` describes what counts as a serious problem in this repo.
