# Madness

A college basketball survivor platform. It runs two competitions off one engine
and one UI: a **regular-season** pool played over NCAA game days, and a **March
Madness** pool played over tournament rounds. The brand is MADNESS year-round.

Copied from the NFL Survivor codebase (`tylerherman19/NFL-Survivor`, `main`) and
pointed at its own Supabase project — the two deployments share no data.

## Competition modes

The survivor mechanic is identical in both modes: one pick per **pick period**,
a team can't be reused, a win advances, a loss eliminates, picks lock at the
period's deadline, last entry standing wins. What changes is what the product
shows and what it calls things.

| | Regular Season | March Madness |
| --- | --- | --- |
| Pick period | a calendar day — "Saturday, January 24" | a round day — "First Round · Thursday" |
| Supporting line | College Basketball Survivor | Tournament Survivor |
| Seeds / regions / rounds | hidden | shown |
| Schedule grouped by | date | round |
| Pick history labelled by | date | round |
| Team context | AP Top 25 position | tournament seed |

The mode is an administrator setting stored on the pool, configured at
**Admin → Pool Configuration**. It is never inferred from the calendar month,
and switching it never deletes players, picks or history — it only reorganises
how the same survivor record is displayed.

Three modules carry the whole system:

- `src/lib/competition.ts` — pure, shared by server and client. Capabilities
  (`showSeeds`, `groupScheduleByRound`, …), terminology, the tournament round
  vocabulary, and `buildPickPeriods()`, which turns slates plus games into the
  labelled pick periods every page renders.
- `src/lib/pool.ts` — server-side read/write of the active pool's config.
  Falls back to regular-season defaults when no pool row exists, so the app
  still renders before `017` is applied.
- `supabase/migrations/017_pool_configuration.sql` — the `pools` table.

Components consume the capability/copy objects rather than testing the mode
inline. Adding a mode-dependent behaviour means adding a capability, not
another conditional.

## Differences from NFL Survivor

- **No email.** `getResend()` in `src/lib/email.ts` returns a stub that
  discards every send unless `EMAILS_ENABLED=true`. The `/api/cron/reminders` job
  still runs on schedule; it just has nothing to deliver.
- Separate Supabase project, separate Vercel project.
- The product is branded Pick and Pray (the P& mark in `public/logo.png`), with `pickandpray.org` links.

## Local setup

```bash
npm install
cp .env.example .env.local   # fill in the values
npm run dev
```

## Environment

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-side DB access (bypasses RLS) |
| `SESSION_SECRET` | Signs sessions and links. Generate with `openssl rand -base64 32`. Vercel production rejects weak values at startup. |
| `MONITOR_SECRET` | Match the bearer secret configured in the GitHub uptime workflow. |
| `AUTOMATION_V2_ENABLED`, `TOURNAMENT_RELIABILITY_ENABLED` | Vercel production always uses the durable paths. Leave unset or set to `true` there. Isolated legacy fixtures can run with the switches off. |
| `OUTBOX_DELIVERY_ENABLED` | Must be `true` with `EMAILS_ENABLED=true` for queued player mail to send, subject to delivery mode. |
| `ADMIN_PASSWORD_HASH` | bcrypt hash of the admin password |
| `RESEND_API_KEY` | Unused while `EMAILS_ENABLED` is off |
| `EMAILS_ENABLED` | Must be exactly `true` to send mail. Anything else = silence |
| `PASSWORD_RESET_EMAILS_ENABLED` | Also must be exactly `true` to deliver password reset links. Defaults to off. |
| `CRON_SECRET` | Authenticates Vercel cron requests |
| `ALERT_SMS_TO` | Where failure texts and the daily summary go, e.g. `5551234567@tmomail.net` (T-Mobile email-to-SMS). Comma-separate for several. Sent directly in production (see Audit log and failure alerts) |
| `OPERATIONAL_ALERTS_ENABLED` | `false` stops alert texts in production; `true` allows them outside production |
| `ODDS_API_KEY` | Optional. The Odds API key for spreads and totals on the schedule; without it the schedule shows no odds |
| `NEXT_PUBLIC_APP_URL` | Base URL used in links |

## Database

On a blank development or staging project, apply the SQL files in
[`supabase/migrations/`](supabase/migrations) in filename order. Missing
numbers are intentional. The files create the public and sandbox schemas.

On an existing database, verify the actual schema and apply only the reviewed,
unapplied migrations. Earlier migrations contain destructive setup. For the
current production upgrade and verification order, use the
[scheduler runbook](docs/reliability/RUNBOOK.md#vercel-hobby-scheduler).

Large reads (a season's games and picks) are paged through `src/lib/db.ts`:
PostgREST silently caps every response at 1,000 rows by default. The first
page asks for the exact row total, so the remaining pages are fetched together
rather than one after another.

## Design system

One set of values carries every screen: the `.shell` tokens at the top of
`src/app/components/pp.module.css` for the pool pages, and `:root` in
`src/app/globals.css` (mapped to Tailwind) for admin and forms.

- **Type:** Saira Condensed (one weight, 800) for titles, scores and big
  numbers; Source Sans 3 for everything else. Seven sizes (12, 14, 16, 20, 28,
  40, 52px) and three weights (400, 600, 800). Tailwind's size and weight
  utilities are remapped onto the same scale.
- **Color:** cool off-white page (`#F6F7F9`), white cards with a 1px divider
  border, charcoal header and scoreboard, and one cool-gray family (ink,
  secondary text, dividers, fills, control borders). One accent all year,
  blue `#1A66D2`, set by `themeStyle()` in `src/lib/poolTheme.ts`: it marks the
  main button on a screen and focus rings, nothing else. Links, tabs and
  today markers are ink; your own Standings row is outlined in gray. Green
  means won or alive, red lost or out, amber only your own missing pick, and
  each always sits next to a word. No tinted backgrounds except the red behind
  error messages.
- **Shape:** data rows are square; buttons and panels use 6px corners, inputs
  4px. Dividers are 1px. The one shadow is for floating surfaces.
- **Focus and motion:** every control shows a 3px focus ring in the accent (the light accent on charcoal); inputs a 2px one. Transitions are
  140ms; the score ticker and live dot respect reduced motion.

## Caching

Data that is the same for every visitor is cached on the server and shared:

- **Season data** for Today and the sweat board (`src/lib/dashboard.ts`): an
  outline (pool settings, game days, entries) and a compact history (picks and
  results before the active day). Picks for the active day and later, and the
  active day's games, are always read live.
- **The signup cutoff** instant, **team conferences** and the trimmed **ESPN
  team directory** (`src/lib/sharedData.ts`, `src/lib/season.ts`).

Every write to contest data must call `revalidateContest()`
(`src/lib/revalidateContest.ts`), which invalidates the `contest` cache tag.
Saving a pick passes `{ picksOnly: true }`, because open-day picks are read
live. Cached season data also expires after 60 seconds as a backstop, so a
missed call means at most a minute of stale standings. Test mode (draft mode)
never reads or writes these caches.

The score ticker (`/api/live-scores`) and sweat board (`/api/sweat`) responses
are cached by Vercel's CDN: 10 seconds while games are on, up to a minute
before a tip but never past it (30 seconds for the sweat board), and 5 minutes
once the day is done. Browsers keep a copy for 5 seconds. Test-mode browsers
request `?sandbox=1`, which is never cached. Timing rules live in
`src/lib/livePolling.ts`.

## Scheduled jobs

Supabase Cron owns recurring contest work after cutover. It checks once a minute
for due work and dispatches one authenticated Vercel batch only when needed.

| Job | When |
| --- | --- |
| Auto-assign missed picks | After lock, in bounded, resumable batches. |
| Sync results and grade | While games are in progress and as corrections arrive. |
| Open the next game day | From 3 a.m. Central, once results, assignment, and grading allow a safe turnover. |
| Reminders | In the two-hour and 30-minute pre-lock windows. Player email is governed by its separate delivery settings. |
| Daily operator summary | Vercel at 13:00 UTC. |
| Manual worker recovery | GitHub Actions or the authenticated worker. |

Vercel's older recurring contest schedules are backstops during cutover. They
stand down once the Supabase scheduler is enabled. Remove their registrations
after real production runs have been verified, keeping the daily operator summary.

## Audit log and failure alerts

**Admin → Audit** shows what players and admins did and what failed. Failures
(scheduled jobs, ESPN syncs, any API 500, uncaught crashes via
`src/instrumentation.ts`, failed email sends) are reported through
`reportFailure()` in `src/lib/alerts.ts`, which writes a `job-failed`,
`server-error` or `email-failed` row and texts `ALERT_SMS_TO`.

- Repeats of the same failure within 10 minutes collapse into one row.
- At most one text per failure type per 30 minutes.
- Test-mode (sandbox) failures go to the sandbox trail and never text.
- In Vercel Production, texts go straight to the email provider (`src/lib/alertDelivery.ts`)
  and do not wait for `EMAILS_ENABLED`, `OUTBOX_DELIVERY_ENABLED` or the admin delivery mode,
  which only govern player mail. They need `ALERT_SMS_TO` and `RESEND_API_KEY`, and go only to
  `ALERT_SMS_TO`. `OPERATIONAL_ALERTS_ENABLED=false` turns them off; previews and local runs
  only record them unless it is `true`. The audit page's **Send test text** button reports
  whether the provider accepted it.
- `.github/workflows/uptime.yml` checks `/api/health` and `/api/operations/health` at :07 and :37 past the hour from GitHub, independently of the scheduler and Resend. A missing monitor secret fails the
  workflow, even when basic availability passes. GitHub notifies whoever
  last edited the workflow's schedule about a failed run (per their notification settings);
  scheduled runs are best-effort and GitHub pauses them after 60 days without repository activity.

Cron routes accept `GET` with the `CRON_SECRET` bearer token only. The admin
buttons call the same routes with `POST` and the admin session, so a link
can't trigger a job through the admin's cookie.

ESPN is polled for the ACC, Big East, Big Ten, Big 12, SEC, Pac-12 and the NCAA
tournament.

## Scripts

```bash
npm run dev      # dev server
npm run build    # production build
npm run lint     # eslint
npm test         # node --test over src/lib/*.test.ts
```

## Launch and operations

Social metadata, crawler files, and branded fallback screens ship with the app. See [deployment checks](docs/operations.md) for the primary domain, support contact, Vercel analytics enablement, read-only health monitoring, and data export/backup guidance.

## Operational reliability

See the [current production runbook](docs/reliability/RUNBOOK.md) for
scheduler activation, readiness checks, and recovery. The
[original operational release guide](docs/automation-release.md) documents
the earlier staged rollout and the delivery and backup safeguards.

Validation: `npm test`, `npm run test:db`, `npm run test:operations`,
`npm run test:e2e`, `npm run lint`, `npm run build`. Browser fixtures use
synthetic data on loopback ports; `npx playwright install chromium` is required.
