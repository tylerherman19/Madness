# Free-plan usage model

The site must stay inside the free Vercel and Supabase plans. Vercel limits apply to the last 30 days: 240 minutes of Active CPU, 1,000,000 CDN requests and 1,000,000 function invocations. Supabase includes 5 GB of uncached egress per billing cycle.

Modelled 2026-12-27 for the 30 days that hold the 2027 tournament, with 500 entries, 78 hours of live games, and the separate demo project shown for 10 hours. Costs per request were measured on a local production build with a simulated tournament day; no load was put on the live accounts.

| 30 days | CPU before | CPU now | CDN requests before | CDN requests now | Supabase egress before | Supabase egress now |
| --- | --- | --- | --- | --- | --- | --- |
| Expected | ~810 min | ~170 min | ~1.8M | ~0.6M | 3.5–13 GB | 0.4–1.4 GB |
| Heavy | ~1,130 min | ~225 min | ~4.1M | ~0.97M | 5–18 GB | 0.5–1.6 GB |

A heavy month only just fits, so check opening day (below). A quiet month before the tournament is about 60 minutes at most, demo included.

Supabase's free plan also has 1 GB of logs, and each API request logs about 2.2 KB (measured by the demo work). Requests fall from about 1.3 million (2.9 GB) to 300,000 (0.7 GB) in the expected month, and from 1.7 million (3.7 GB) to 350,000 (0.8 GB) in the heavy one. These counts are the roughest part of the model.

Egress is a range because Supabase does not say whether it counts bytes before or after compression.

## What was measured

Local CPU per request with 500 entries (one 2nd Round day in progress):

| Request | Before | Now |
| --- | --- | --- |
| `/api/sweat`, new copy | 85 ms, 105 KB read | 20–30 ms, 0–2 KB read |
| `/api/live-scores`, new copy | 100 ms, 72 KB read | 10–20 ms, nothing read |
| New copies per hour of games, per CDN region | 360 of each | 120 of each |
| Home, signed in | 40 ms | 40 ms |
| Pick page | 27–34 ms | 27–34 ms |
| Password check | 260 ms | 260 ms |
| Scheduler run during games | 40–65 ms after the first run | 50 ms |

## What is assumed

- Vercel uses 3 times the local CPU. The live sweat page averaged 35 ms over 26 requests, against 13–15 ms locally.
- Expected: 500 active people on March 18, falling to 100 by the final; each opens the site 4 times on a game day and leaves it visible for 1 hour of games; viewers reach 2 CDN regions.
- 1,500 sign-ups and logins, about 2,600 pick saves, and 10 CPU minutes a month for the demo (its own measurement, doubled).
- Heavy: 7 opens, 2.5 hours, 3 regions.

## What keeps it low

- `src/lib/livePolling.ts`: during games the CDN keeps a feed for 30 seconds and pages ask every 60. A score can be about 95 seconds old at worst, about 45 on average, plus ESPN's own delay. It was about 40 and 20.
- `src/lib/espn.ts`: tournament days read one ESPN group, not seven.
- `src/lib/sharedData.ts` (`getLockedDay`): after the lock the feeds share one copy of entries, picks and games. The active day and pool settings are shared for a minute at all times.
- `src/lib/tournamentJobs.ts`: final scores are collected every 2 minutes during games, not every minute.
- `src/lib/contestUpdatePolicy.ts`: a new count of picks in refreshes an open page at most every 5 minutes before the lock. Results and the lock still refresh it at once.
- `src/lib/visiblePolling.ts`: a page untouched for 20 minutes asks a third as often while games are on, so its scores can be over 3 minutes old until someone touches it.

## Checking it

Compare the Vercel usage page with this table on the evening of March 18. Opening day alone should use about 20 to 25 minutes of CPU. If it uses more than 30, run the CPU budget workflow (see RUNBOOK.md) and raise `LIVE_CDN_SECONDS` and `LIVE_POLL_MS`.
