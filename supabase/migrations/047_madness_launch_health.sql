begin;

-- Worker freshness and the actual contest state are separate signals. A worker
-- can run successfully many times while a blocked playing day stays active.
create or replace function public.madness_turnover_health(p_now timestamptz)
returns jsonb language sql stable set search_path = pg_catalog as $fn$
  with local_clock as (
    select p_now at time zone 'America/Chicago' as local_now
  ), contest as (
    select p.season_year, p.starts_on, p.competition_mode, c.local_now, s.slate_date as active_date
    from local_clock c
    join public.pools p on p.is_active and p.status in ('open', 'live')
    left join public.slates s on s.is_active and s.season_year = p.season_year
    where c.local_now::time >= time '03:15'
      and (p.starts_on is null or p.starts_on <= c.local_now::date)
      and (p.competition_mode = 'regular-season' or not coalesce((public.contest_state()->>'stopped')::boolean, false))
      and (s.slate_date is null or s.slate_date < c.local_now::date)
  ), expected as (
    select c.active_date, greatest(
      (select max(s.slate_date) from public.slates s
       where s.season_year = c.season_year and s.slate_date <= c.local_now::date
         and (c.starts_on is null or s.slate_date >= c.starts_on)
         and exists (select 1 from public.games g where g.slate_id = s.id)),
      (select max(d.day::date)
       from generate_series(
         greatest(coalesce(c.active_date + 1, c.starts_on), date '2027-03-18')::timestamp,
         least(c.local_now::date, date '2027-04-05')::timestamp,
         interval '1 day'
       ) d(day)
       where c.season_year = 2027 and c.competition_mode = 'march-madness'
         and public.march_2027_round(d.day::date) is not null)
    ) as expected_date
    from contest c
  )
  select coalesce((
    select jsonb_build_object(
      'problem', case when op.progress->>'waiting' = 'true'
        and op.last_success_at >= (e.expected_date + time '03:00') at time zone 'America/Chicago'
        then 'turnover-blocked' else 'turnover-overdue' end,
      'activeDate', e.active_date,
      'expectedDate', e.expected_date
    )
    from expected e
    left join public.operation_runs op on op.key = 'recurring:advance'
    where e.expected_date is not null and (e.active_date is null or e.active_date < e.expected_date)
  ), 'null'::jsonb);
$fn$;

create or replace function public.madness_launch_health(p_now timestamptz)
returns jsonb language sql stable set search_path = pg_catalog as $fn$
  select jsonb_build_object(
    'scheduler', public.madness_scheduler_health(),
    'turnover', public.madness_turnover_health(p_now),
    'jobsNeedReview', exists (select 1 from public.operation_runs where status = 'review'),
    'notificationsNeedReview', exists (
      select 1 from public.notification_outbox where status = 'review' and attempts >= 6
    ),
    'deliveryMode', (select mode from public.delivery_settings where id),
    'gradingBackupReady', to_regclass('public.madness_pending_grading') is not null
      and coalesce(position('madness_pending_grading' in pg_get_functiondef(to_regprocedure('public.contest_backup()'))) > 0, false),
    'pickIdentityReady', to_regprocedure('public.pick_game_side(public.picks,public.games)') is not null
      and to_regprocedure('sandbox.pick_game_side(sandbox.picks,sandbox.games)') is not null,
    'entryMaintenanceReady',
      to_regprocedure('public.remove_unpicked_player(uuid,text,text)') is not null
      and to_regprocedure('sandbox.remove_unpicked_player(uuid,text,text)') is not null
      and to_regprocedure('public.import_player_for_setup(text,text,text,text,boolean,text,text,timestamptz,text)') is not null
      and to_regprocedure('sandbox.import_player_for_setup(text,text,text,text,boolean,text,text,timestamptz,text)') is not null,
    'contestUpdateReady', to_regprocedure('public.contest_update_signal(timestamptz)') is not null
      and to_regprocedure('sandbox.contest_update_signal(timestamptz)') is not null
  );
$fn$;

revoke all on function public.madness_turnover_health(timestamptz), public.madness_launch_health(timestamptz) from public, anon, authenticated;
grant execute on function public.madness_turnover_health(timestamptz), public.madness_launch_health(timestamptz) to service_role;

notify pgrst, 'reload schema';
commit;
