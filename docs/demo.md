# Roadshow demo

A copy of the site for showing people how the contest works. Anyone with its
link sees day four of March Madness in progress with 500 made-up entries: live
games, eliminations, the sweat board, the schedule, the pick grid, and the
organizer's side behind a login.

## How it works

- It is this same app, deployed as a second Vercel project with `DEMO_MODE=true`.
- **It has no database.** `src/lib/supabase.ts` hands every query to
  `src/lib/demo/database.ts`, which answers from `src/lib/demo/data.json`. The
  demo uses nothing of the Supabase plan and cannot reach the real contest: it
  has no address or key for it.
- The data file is made by `npm run demo:build` with the real migrations and the
  real grading, on a local in-memory database. Run it again after a migration
  changes a table; `npm run test:demo` fails if the file is out of date.
- The clock (`src/lib/demo/time.ts`) plays 5:20 to 8:20 PM Central on Sunday,
  March 21, 2027 over and over, at normal speed. It is worked out from the real
  time, so everybody sees the same moment on any date. Four games end in those
  three hours, and there is always one being played.
- A visitor who logs in can make the next pick. It is kept in a cookie in their
  own browser. Every other change is refused with a message saying this is a demo.

## Settings of the Vercel project

| Name | Value |
| --- | --- |
| `DEMO_MODE` | `true` |
| `DEMO_ADMIN_PASSWORD_HASH` | bcrypt hash of the demo login's password |
| `TOURNAMENT_RELIABILITY_ENABLED` | `true` |
| `NEXT_PUBLIC_APP_URL` | the demo's own address |

Set nothing else. Sessions are signed with a public value in the code, because
they only open made-up data. The project must have no `SESSION_SECRET` of the real
site, and no `SUPABASE_*`, `RESEND_*`,
`CRON_SECRET` or alert settings. Without `CRON_SECRET` the daily jobs in
`vercel.json` are turned away at once.

The login's email is `test@pickandpray.org`. It exists only in the demo's data.

## Staying inside Vercel's free plan

The demo shares the 240 CPU minutes per 30 days with the real site.

- The two score feeds and the refresh signal are one shared copy at the CDN, so
  more people watching cost no more.
- A tab nobody has touched for two hours stops asking.
- Search engines are told to stay away, and visitor analytics are off.
- A server that has spent 3 CPU minutes on the demo in one day sends visitors to
  `public/demo-resting.html`, a plain file, until the next day
  (`src/lib/demo/budget.ts`).
