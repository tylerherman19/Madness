# Rollout, activation and recovery

## Vercel Hobby scheduler

The database checks what is due every minute. It sends a single authenticated batch request to Vercel only when there is work. The application keeps per-job leases and retry times. Supabase performs routine retention directly. GitHub can call the worker once for manual recovery and checks availability independently every 30 minutes. The original rollout below documents the earlier scheduler.

1. Confirm the production database is `March-1` (`ugyimdqnyanmxayhdvje`) and verify the last encrypted backup restored. Rehearse an idle period, an active slate, the shared Elite Eight deadline, an incomplete feed and a missed worker run with isolated fixtures.
2. Keep the old fan-out stopped during recovery from a Vercel quota pause. Run `hobby-scheduler-pause.sql` in the production Supabase SQL editor and confirm the listed jobs are inactive. Verify the pre-cutover schema, then apply only the missing migrations through 050, in order. They do not activate dispatch. Confirm a new public backup includes `madness_pending_grading` and restores successfully.
3. Confirm Vercel serves the reviewed revision and both legacy automation flags are absent or exactly `true`. Confirm the independently configured monitor authenticates and the production session secret passes startup validation. Use **Run Madness worker manually** with `batch` to check eligibility and dispatch. If GitHub still marks the replaced workflow as manually disabled, verify `main` contains the dispatch-only definition before enabling it, or call the authenticated batch endpoint using existing authorization. A no-work response is valid between slates.
4. Run `hobby-scheduler-cutover.sql` as the existing cron owner. Verify the three old jobs are inactive, the two new jobs are active, and `/api/operations/health` reports no overdue work. Check actual assignment, grading and turnover on a representative slate. Measure idle dispatch and keep the old jobs inactive. The Vercel backstops now skip the work handled by the active database scheduler. After verification, unregister overlapping Vercel cron entries and preserve the separate operator daily summary.
5. For rollback, run `hobby-scheduler-pause.sql`. Keep the durable operation and grading queues. Resume individual urgent jobs manually as needed while repairing the worker. Recheck deferred results and assignment before reopening fast cadence. Keep email delivery settings at their existing values during this cutover.

### Active day did not advance

The health response separates scheduler activity from turnover. `turnover-blocked`
means the worker ran and reported a wait. `turnover-overdue` means a known playing
day should be active by now. The response includes the active and expected Central
dates. Dark days and finished contests can remain idle.

1. Check **Admin → System** for the active date, scheduler status and open incidents. Compare this with today's expected schedule and pick deadline.
2. If a picked game is postponed, void, or disputed, confirm the status and affected entries in **Admin → Results**. Use the existing reasoned result or void controls. Review pending assignment and grading.
3. If the next slate is missing or held, verify it in **Admin → Schedule** and correct the feed or schedule before advancing. If the deadline already passed, use **Jump to the current day** only after checking its preview and which days it will skip.
4. Confirm the expected date is active, picks are available if the deadline is still open, and operations health cleared the turnover problem. A worker response alone is insufficient verification.

### Usage checks

See [USAGE.md](USAGE.md) for the modelled month to compare against.

Use the [March team Fluid Active CPU dashboard](https://vercel.com/march14/~/usage/vercel-functions-fluid-cpu-duration?view=Projects) with **All Projects** and **Last 30 Days**. Record a baseline at restart, check the first active slate, and track the trend through representative tournament traffic. Target less than 180 of the 240 available CPU minutes. Trigger **Check Madness Hobby CPU budget** with the dashboard minutes and an optional 30-day projection. It alerts at 120 minutes or a projected 240 minutes, and slows optional work at 180 minutes. A subsequent check below 120 minutes with a projection below 180 clears conservation. This workflow takes measured usage as input because provider billing totals in dollars do not establish Hobby CPU minutes.

For each new recurring job or browser poll, document its owner, due condition, maximum frequency, retry cap, success signal, off switch and expected 30-day load. Model a busy period and an outage as well as a normal idle day.

## Original scheduler rollout

Initial implementation did not change production. The subsequent merge authorization permits the reviewed application merge; database and email activation remain separate. Keep `EMAILS_ENABLED=false`, `OUTBOX_DELIVERY_ENABLED=false`, `PASSWORD_RESET_EMAILS_ENABLED=false` and database mode `record-only` throughout implementation and initial staging. Never put real player credentials or real recipient lists in load fixtures.

## Rollout order

1. Identify the deployed Supabase project from trusted deployment configuration. Inspect applied migrations/functions/RLS with read-only queries. Do not assume the currently open dashboard project is the correct one.
2. Verify an encrypted pre-change backup and restore it into an isolated database. Retain source revision, migration list and encryption keys separately. Existing migrations 001–024 include historical destructive setup: **never rerun them on production**.
3. Apply only additive 025, 026, 027 to an isolated copy with matching prerequisites. Run `npm ci`, typecheck, unit tests, `test:db`, `test:operations`, `test:tournament`, browser tests and the real PostgreSQL concurrency suite. Existing legacy tests deliberately cover the pre-025 schema; the new suite executes the entire chain.
4. Configure a separate hosted staging database and preview environment. Set `PREVIEW_DATABASE_CONFIRMED=true` only after confirming isolation. Preview DB access otherwise fails closed. Keep email switches false.
5. Run the staged load scenarios below; record actual plan, region, limits, latency and errors. Verify policy/RPC exposure as anonymous/authenticated roles. Check record-only campaign/assignment completion and restore the resulting snapshot.
6. Production migrations and worker/email activation require their operating authorization. The application can be merged first with `TOURNAMENT_RELIABILITY_ENABLED` absent/false: normal picks use the existing acceptance path, with provider calls removed, until schema verification and activation. Apply 025–027 together during a quiet window, then deploy the matching application with email still off. Do not delete old queued work or reset/seed contest data.
7. Set `AUTOMATION_V2_ENABLED=true` and `TOURNAMENT_RELIABILITY_ENABLED=true` only after new schema readiness. Enable the new scheduler and verify each workload's actual progress. The two flags also control the GitHub fallback job via repository variables; keep deployment and repository values consistent.
8. Prefer the reviewed Supabase Cron/pg_net/Vault template in `scheduler.sql` for regular invocation. Configure extensions, Vault secrets and endpoint authentication explicitly. The template is intentionally not a migration. Monitor pg_net responses and workload success independently. GitHub remains an independent monitor/fallback, with no precise cadence promise.
9. Verify operations health immediately and through a full simulated tournament day. A healthy HTTP endpoint does not prove assignments, grading, campaigns or reminders completed.

## Email connection and activation — separate deliberate action

- Confirm the intended paid Resend account, account-enforced allowance/rate, overage policy and any spending decision with the owner. Do not purchase/upgrade here.
- Verify sender domain/DNS and `pool@pickandpray.org`, API-key scope and sender identity. Store key server-side.
- Configure signed webhook endpoint and `RESEND_WEBHOOK_SECRET`; verify acceptance/delivery, bounce and complaint callbacks, duplicates and delayed order using allowlisted addresses only.
- Generate `RECOVERY_EMAIL_KEY` (32 random bytes, base64) through the secret manager; store separately from DB backups. Retain keys needed for unexpired encrypted messages. No recovery tokens in query history, screenshots, ordinary logs or admin previews.
- With explicit test-send authorization, enable master/outbox switches and choose **Test recipients** with an explicit allowlist and reason. Use a new campaign created after the activation boundary. Confirm non-allowlisted records remain held. Recovery additionally requires its separate switch.
- Check actual throughput, suppression, reminders that become complete, expired reminders, provider quota pause and retry timing. Test reset expiry/supersession independently of optional announcement preferences.
- Before live, inventory held/pending/processing/review records and campaign creation times. Mode changes hold queued records and never release historical mail. Old/test campaigns expanded later stay held. Cancel historical tests and create a new, explicitly reviewed live campaign. Do not bulk-release held mail.
- Live mode requires separately approved server configuration `LIVE_EMAIL_ACTIVATION_APPROVED=true`, the master/outbox switches and provider key, followed by an authenticated, audited mode change with reason. Set this only after separate authorization.
- Verify dashboard mode actor/time, test results, monitoring, backup/restore, account allowance and scheduler cadence. Acceptance is not delivery; delivery is not reading.

## Targets and staged scenarios

Targets to validate, not claims already demonstrated: pick API p95 <=500ms / p99 <=1s under the intended deadline burst; assignments of 2,000 eligible entries <=5 minutes after lock; normal results freshness <=2 minutes; no eligible delivery backlog older than its SLA; 1,000 reminder requests accepted by the provider <=10 minutes, subject to verified account limits and actual scheduler/DB/provider performance.

- `LOAD_TEST_ACK=ISOLATED_STAGING LOAD_TEST_URL=<staging> LOAD_TEST_CONCURRENCY=1000 LOAD_TEST_SECONDS=30 node scripts/load-staging.mjs` exercises shared viewers. Production hostname is explicitly blocked.
- For pick bursts, provide `LOAD_TEST_MODE=pick` and `LOAD_TEST_FIXTURES=<restricted JSON file>` with at least 2,000 staged entries. Each fixture is `{cookie,pick:{slate_id,team,pick_id?,expected_version?},requestId}`. A request ID identifies one action; replay fixtures measure retries, not independent changes. Provide distinct fixture files for insert/change races. Never commit sessions.
- `CONCURRENCY_TEST_ACK=EMPTY_DISPOSABLE_DATABASE STAGING_DATABASE_URL=<empty local/staging Postgres> node scripts/test-postgres-concurrency.mjs` refuses nonempty public databases, installs the fixture schema and tests real multi-connection races/lock waits. It never has a production default.
- Run a 1,000-recipient provider-connected wave only with explicit test-recipient authorization and account allowance. Record request start/acceptance, queue age/drain, retries and callbacks; do not infer performance from mocked sends.

## Interrupted work

- Jobs: allow the lease to expire; the next authenticated invocation claims unfinished work. Review exhausted retries in System → Background jobs. Correct the cause and retry with a reason; never clear active ownership tokens.
- Assignments: accepted picks and documented eliminations survive; missing quota counts identify unfinished entries. Never substitute new rankings/results for frozen inputs. Missing snapshots require review.
- Email: same message ID and frozen payload on uncertain retry; same provider idempotency key. More than 23 hours after first attempt, do not resend blindly. Reconcile with provider logs/message ID and signed events. No manual action can make an already accepted email unsent.
- Campaign: audience cursor and unique recipient records resume without duplicates. Cancellation stops remaining unsent rows; in-flight requests may already have reached Resend.
- Corrections: inspect incident/game history, regrade current results, explicitly restore disputed entries with a reason, inspect downstream eligibility and notification history. Keep superseded notices as historical evidence; do not rewrite them to appear current.

## Backup and rollback

`contest_backup` refuses unknown tables and now covers all 23 current application tables, including encrypted recovery payloads, campaigns, recipients, attempts, events, receipts, revisions, rules, checks and incidents. The restore harness compares complete row digests and basic orphan checks in isolation. A data snapshot is not a replacement for schema migrations, RLS, Vault secrets, cron configuration or deployment settings.

Run backups/retention outside pick-deadline traffic: the existing consistent snapshot uses table share locks. Keep encryption key, matching source revision and schema separately. Restricted reset bodies are scrubbed after expiry plus one day; general content/recipient payloads after 30 days; attempts/events/checks after 90 days. Contest picks/revisions/audits remain retained. Decide the final contest evidence retention period with the organizer before archival cleanup.

To pause: turn email master switch off, set record-only mode, disable new scheduler dispatch and repository worker variable. Preserve all queue/receipt records. Already-started provider requests cannot be recalled. To roll back application code, retain additive schema and data; do not drop new tables. Old app binaries do not satisfy new operational semantics, so keep delivery and old worker paths paused until a reviewed recovery/redeployment. Verify applied function definitions and role grants after any schema recovery.

Recovery dashboard intentionally shows backup/restore telemetry as unavailable unless independently observed; inspect the actual backup workflow artifact and restore result. Do not substitute a fabricated timestamp.
