-- Install without registering or enabling a production schedule.
begin;
set local lock_timeout = '5s';

create table if not exists public.madness_scheduler_state (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  conserve boolean not null default false,
  request_id bigint,
  requested_at timestamptz,
  retry_after timestamptz,
  failures integer not null default 0,
  due_since jsonb not null default '{}'::jsonb,
  last_tick_at timestamptz
);

create table if not exists public.madness_pending_grading (
  slate_id uuid primary key references public.slates(id) on delete cascade,
  revision uuid not null default gen_random_uuid(),
  queued_at timestamptz not null default clock_timestamp()
);

alter table public.madness_scheduler_state enable row level security;
alter table public.madness_pending_grading enable row level security;
revoke all on public.madness_scheduler_state, public.madness_pending_grading from public, anon, authenticated, service_role;
insert into public.madness_scheduler_state(id) values (true) on conflict do nothing;

create or replace function public.madness_mark_grading(p_slate uuid) returns void
language sql security definer set search_path = pg_catalog as $fn$
  insert into public.madness_pending_grading(slate_id)
  select id from public.slates where id = p_slate
  on conflict (slate_id) do update set revision = gen_random_uuid();
$fn$;

create or replace function public.madness_queue_game_grading() returns trigger
language plpgsql security definer set search_path = pg_catalog as $fn$
begin
  if tg_op = 'UPDATE' then
    if (new.slate_id, new.result, new.home_team, new.away_team)
      is not distinct from (old.slate_id, old.result, old.home_team, old.away_team) then
      return null;
    end if;
    if old.result <> 'pending' and old.slate_id <> new.slate_id then
      perform public.madness_mark_grading(old.slate_id);
    end if;
    if new.result <> 'pending' or (old.result <> 'pending' and old.slate_id = new.slate_id) then
      perform public.madness_mark_grading(new.slate_id);
    end if;
  elsif tg_op = 'INSERT' then
    if new.result <> 'pending' then perform public.madness_mark_grading(new.slate_id); end if;
  elsif old.result <> 'pending' then
    perform public.madness_mark_grading(old.slate_id);
  end if;
  return null;
end
$fn$;

create or replace function public.madness_queue_pick_grading() returns trigger
language plpgsql security definer set search_path = pg_catalog as $fn$
begin
  if tg_op = 'UPDATE' then
    if (new.slate_id, new.player_id, new.team, new.loss_excused)
      is not distinct from (old.slate_id, old.player_id, old.team, old.loss_excused) then
      return null;
    end if;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    if exists (select 1 from public.games where slate_id = new.slate_id and result <> 'pending') then
      perform public.madness_mark_grading(new.slate_id);
    end if;
  end if;
  if tg_op = 'DELETE' or (tg_op = 'UPDATE' and old.slate_id <> new.slate_id) then
    if exists (select 1 from public.games where slate_id = old.slate_id and result <> 'pending') then
      perform public.madness_mark_grading(old.slate_id);
    end if;
  end if;
  return null;
end
$fn$;

create or replace function public.madness_queue_completed_assignment() returns trigger
language plpgsql security definer set search_path = pg_catalog as $fn$
begin
  if exists (select 1 from public.games where slate_id = new.id and result <> 'pending') then
    perform public.madness_mark_grading(new.id);
  end if;
  return null;
end
$fn$;

drop trigger if exists games_queue_grading on public.games;
create trigger games_queue_grading after insert or delete or update of slate_id, result, home_team, away_team
  on public.games for each row execute function public.madness_queue_game_grading();
drop trigger if exists picks_queue_grading on public.picks;
create trigger picks_queue_grading after insert or delete or update of slate_id, player_id, team, loss_excused
  on public.picks for each row execute function public.madness_queue_pick_grading();
drop trigger if exists slate_assignment_queue_grading on public.slates;
create trigger slate_assignment_queue_grading after update of auto_assign_completed_at, is_active
  on public.slates for each row
  when ((new.auto_assign_completed_at is not null and new.auto_assign_completed_at is distinct from old.auto_assign_completed_at)
    or (new.is_active and not old.is_active))
  execute function public.madness_queue_completed_assignment();

-- Seed finals for the current contest so an outage before migration cannot lose grading.
insert into public.madness_pending_grading(slate_id)
select s.id from public.slates s join public.pools p on p.is_active and p.season_year = s.season_year
where (p.starts_on is null or s.slate_date >= p.starts_on)
  and exists (select 1 from public.games g where g.slate_id = s.id and g.result <> 'pending')
  and (s.is_active or exists (select 1 from public.picks where slate_id = s.id))
on conflict do nothing;

create or replace function public.madness_grading_queue()
returns table (slate_id uuid, revision uuid)
language sql stable security definer set search_path = pg_catalog as $fn$
  select q.slate_id, q.revision
  from public.madness_pending_grading q
  join public.slates s on s.id = q.slate_id
  join public.pools p on p.is_active and p.season_year = s.season_year
  where s.slate_date <= (now() at time zone 'America/Chicago')::date
    and (p.starts_on is null or s.slate_date >= p.starts_on)
  order by s.is_active desc, q.queued_at, q.slate_id
  limit 5;
$fn$;

create or replace function public.madness_complete_grading(p_slate uuid, p_revision uuid) returns boolean
language plpgsql security definer set search_path = pg_catalog as $fn$
begin
  delete from public.madness_pending_grading where slate_id = p_slate and revision = p_revision;
  return found;
end
$fn$;

-- Eligibility and normal cadence. Operation leases and failure backoff are applied separately.
create or replace function public.madness_work_candidates(p_now timestamptz)
returns table(workload text, priority integer)
language sql stable security definer set search_path = pg_catalog as $fn$
  with clock as (
    select p_now at time zone 'America/Chicago' as local_now
  ), contest as (
    select c.local_now, c.local_now::date as day, p.season_year, p.starts_on,
      p.status in ('open','live') as is_open,
      p.status = 'upcoming' and p.starts_on between c.local_now::date and c.local_now::date + 1 as starts_soon,
      p.season_year = 2027 and p.competition_mode = 'march-madness' as is_march,
      s.id as active_id, s.slate_date as active_date, s.auto_assign_completed_at,
      public.active_pick_requirement() as requirement,
      st.conserve
    from clock c cross join public.madness_scheduler_state st
    left join public.pools p on p.is_active
    left join public.slates s on s.is_active and s.season_year = p.season_year
  ), pending_results as (
    select
      coalesce(bool_or(not g.time_tbd and g.tip_time > p_now - interval '8 hours'), false) as recent,
      count(*) > 0 as any_pending
    from contest c
    join public.slates s on s.season_year = c.season_year and s.slate_date <= c.day
    join public.games g on g.slate_id = s.id and g.result = 'pending'
    where c.is_open and c.active_id is not null and (c.starts_on is null or s.slate_date >= c.starts_on)
      and (s.id = c.active_id or (s.locks_at <= p_now and
        (s.slate_date >= c.active_date or exists (select 1 from public.picks where slate_id = s.id))))
      and ((not g.time_tbd and g.tip_time <= p_now) or (g.time_tbd and s.slate_date < c.day))
  ), phase as (
    select c.*, r.*, (c.requirement->>'deadline')::timestamptz as deadline,
      c.is_open and exists (
        select 1 from public.games g
        where g.slate_id = c.active_id and g.result <> 'pending' and not g.time_tbd
          and g.tip_time > p_now - interval '8 hours' and g.tip_time <= p_now
      ) as recent_final,
      case when (c.requirement->>'deadline')::timestamptz > p_now
        and (c.requirement->>'deadline')::timestamptz <= p_now + interval '30 minutes' then '30m'
      when (c.requirement->>'deadline')::timestamptz > p_now
        and (c.requirement->>'deadline')::timestamptz <= p_now + interval '2 hours' then '2h'
      end as reminder_window
    from contest c cross join pending_results r
  )
  select w.key, w.rank
  from phase c
  cross join lateral (values
    ('assignment', 10, c.is_open and c.deadline <= p_now and c.auto_assign_completed_at is null, interval '0 seconds'),
    ('reminders', 20, c.is_open and c.reminder_window is not null, interval '0 seconds'),
    -- Keep checking for provider corrections after all games are final. Use
    -- actual tip times so the window crosses midnight and then expires.
    ('results', 30, c.any_pending or c.recent_final, case when c.recent then interval '0 seconds'
      when c.recent_final then interval '5 minutes' when c.conserve then interval '2 hours' else interval '1 hour' end),
    ('grading', 40, exists (select 1 from public.madness_grading_queue()), interval '0 seconds'),
    ('advance', 50, c.is_open and c.active_date < c.day and c.local_now::time >= time '03:00',
      case when c.recent then interval '0 seconds' else interval '15 minutes' end),
    ('schedule', 60, (c.is_open or c.starts_soon) and (c.starts_on is null or c.starts_on <= c.day + 1)
      and (not c.is_march or public.march_2027_round(c.day) is not null or public.march_2027_round(c.day + 1) is not null),
      case when c.deadline between p_now and p_now + interval '4 hours' or c.recent
        or (c.is_march and public.march_2027_round(c.day + 1) is not null)
        then interval '15 minutes' when c.conserve then interval '6 hours' else interval '1 hour' end),
    ('campaigns', 70, exists (select 1 from public.email_campaigns where status = 'expanding'), interval '0 seconds'),
    ('delivery', 80, exists (
      select 1 from public.notification_outbox o join public.delivery_settings d on d.id
      where d.mode <> 'record-only' and d.activation_at is not null and (d.paused_until is null or d.paused_until <= p_now)
        and o.status in ('pending','processing') and o.next_attempt_at <= p_now and (o.lease_until is null or o.lease_until <= p_now)
        and o.provenance = 'public' and o.created_at >= d.activation_at and o.expires_at > p_now
        and (o.first_attempt_at is null or o.first_attempt_at > p_now - interval '23 hours')
        and (d.mode = 'live' or o.recipient = any(d.allowlist))
    ), interval '0 seconds'),
    ('integrity', 90, c.is_open and not c.conserve, interval '23 hours 59 minutes')
  ) w(key, rank, eligible, cadence)
  left join public.operation_runs op on op.key = 'recurring:' || w.key
  where w.eligible and (
    w.key <> 'reminders' or op.progress is null or op.progress->>'slate_id' is distinct from c.requirement->>'slate_id'
      or op.progress->>'deadline' is distinct from c.requirement->>'deadline'
      or op.progress->>'window' is distinct from c.reminder_window
  ) and (op.last_success_at is null or op.last_success_at + w.cadence <= p_now);
$fn$;

create or replace function public.madness_due_work() returns text[]
language sql stable security definer set search_path = pg_catalog as $fn$
  select coalesce(array_agg(w.workload order by w.priority), '{}'::text[])
  from public.madness_work_candidates(now()) w
  left join public.operation_runs op on op.key = 'recurring:' || w.workload
  where op.key is null or (op.status <> 'done'
    and (op.status <> 'review' or w.workload in ('schedule','results','advance'))
    and op.next_attempt_at <= now() and (op.lease_until is null or op.lease_until <= now()));
$fn$;

-- The pg_cron job runs this as the database owner. Row locking and the pg_net
-- response ID keep concurrent dispatches and outage retries bounded.
create or replace function public.madness_dispatch_due_work() returns bigint
language plpgsql set search_path = pg_catalog as $fn$
declare
  st public.madness_scheduler_state%rowtype;
  tick timestamptz := clock_timestamp();
  observed jsonb;
  response_status integer;
  failed boolean;
  canonical_origin constant text := 'https://madness-cyan.vercel.app';
  secret text;
begin
  select * into st from public.madness_scheduler_state where id for update;
  if not st.enabled then return null; end if;

  select coalesce(jsonb_object_agg(workload, coalesce(st.due_since->workload, to_jsonb(tick))), '{}'::jsonb)
    into observed from public.madness_work_candidates(tick);
  update public.madness_scheduler_state set last_tick_at = tick, due_since = observed where id;

  if st.request_id is not null then
    select status_code, coalesce(timed_out, false) into response_status, failed
      from net._http_response where id = st.request_id;
    if not found and st.requested_at > tick - interval '4 minutes' then return null; end if;

    if response_status between 200 and 299 and not failed then
      st.failures := 0;
      st.retry_after := null;
    else
      st.failures := least(st.failures + 1, 5);
      st.retry_after := tick + make_interval(secs => least(900, 30 * (2 ^ st.failures)::integer));
    end if;
    update public.madness_scheduler_state set request_id = null, requested_at = null,
      failures = st.failures, retry_after = st.retry_after where id;
  end if;

  if st.retry_after > tick or cardinality(public.madness_due_work()) = 0 then return null; end if;

  if (select count(*) from vault.decrypted_secrets where name = 'madness_base_url') <> 1
    or (select min(decrypted_secret) from vault.decrypted_secrets where name = 'madness_base_url') is distinct from canonical_origin then
    raise exception 'Madness scheduler origin must match the verified production project';
  end if;
  select min(decrypted_secret) into secret from vault.decrypted_secrets where name = 'madness_cron_secret'
    having count(*) = 1;
  if secret is null or octet_length(secret) not between 16 and 512 or secret ~ '[[:cntrl:]]' then
    raise exception 'Madness scheduler authorization is unavailable';
  end if;

  begin
    st.request_id := net.http_get(url := canonical_origin || '/api/cron/worker?batch=1',
      headers := jsonb_build_object('Authorization', 'Bearer ' || secret), timeout_milliseconds := 220000);
  exception when others then
    raise exception 'Madness could not enqueue its worker request';
  end;
  update public.madness_scheduler_state set request_id = st.request_id, requested_at = tick where id;
  return st.request_id;
end
$fn$;

create or replace function public.madness_scheduler_retention() returns void
language plpgsql set search_path = pg_catalog as $fn$
begin
  if not exists (select 1 from public.madness_scheduler_state where id and enabled) then return; end if;
  perform public.delivery_retention();
  perform public.operation_retention(p_apply := true);
end
$fn$;

revoke all on function public.madness_mark_grading(uuid), public.madness_queue_game_grading(),
  public.madness_queue_pick_grading(), public.madness_queue_completed_assignment(),
  public.madness_work_candidates(timestamptz), public.madness_dispatch_due_work(), public.madness_scheduler_retention(),
  public.madness_due_work(), public.madness_grading_queue(), public.madness_complete_grading(uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.madness_due_work(), public.madness_grading_queue(), public.madness_complete_grading(uuid,uuid)
  to service_role;
notify pgrst, 'reload schema';
commit;
