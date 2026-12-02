-- One read-only, service-role query for the shared browser refresh signal.
-- No private pick choices before lock, player credentials, or individual rows
-- are part of its response. Bookkeeping writes do not change the version.
do $migration$
declare
  target text;
begin
  foreach target in array array['public', 'sandbox'] loop
    if to_regnamespace(target) is null then continue; end if;
    execute format($sql$
      create or replace function %1$I.contest_update_signal(p_now timestamptz)
      returns jsonb
      language sql stable security definer
      set search_path = pg_catalog
      as $fn$
      with pool as (
        select id, season_year, starts_on, status, updated_at
        from %1$I.pools
        where is_active
        limit 1
      ),
      slates as materialized (
        select s.id, s.slate_date, s.slate_number, s.is_active,
          least(s.locks_at, min(g.tip_time) filter (where not g.time_tbd)) as deadline
        from %1$I.slates s
        join pool p on p.season_year = s.season_year and (p.starts_on is null or s.slate_date >= p.starts_on)
        left join %1$I.games g on g.slate_id = s.id
        group by s.id
      ),
      games as materialized (
        select g.id, g.slate_id, g.home_team, g.away_team, g.home_seed, g.away_seed,
          g.tip_time, g.time_tbd, g.round_label, g.region, g.venue, g.tv, g.result
        from %1$I.games g join slates s on s.id = g.slate_id
      ),
      players as materialized (
        select id, full_name, status, elimination_slate, paid
        from %1$I.players
        where coalesce(email, '') not like '%%@nflsurvivor.internal'
      ),
      versions as (
        select md5(concat_ws('|',
          (select row_to_json(p)::text from pool p),
          (select jsonb_agg(jsonb_build_array(s.id,s.slate_date,s.slate_number,s.is_active,
            s.deadline,s.deadline <= p_now) order by s.id)::text from slates s),
          (select jsonb_agg(to_jsonb(g) order by g.id)::text from games g),
          (select jsonb_agg(to_jsonb(p) order by p.id)::text from players p)
        )) as pick_version
      )
      select jsonb_build_object(
        'pickVersion', versions.pick_version,
        'boardVersion', md5(concat_ws('|', versions.pick_version,
          (select count(distinct k.player_id)::text
            from %1$I.picks k join players p on p.id = k.player_id
            join slates s on s.id = k.slate_id
            where s.is_active and p.status = 'alive'),
          (select jsonb_agg(jsonb_build_array(k.id,k.team,k.seed,k.loss_excused)
            order by k.id)::text
            from %1$I.picks k join players p on p.id = k.player_id
            join slates s on s.id = k.slate_id
            where s.deadline <= p_now)
        )),
        'busy', exists (
          select 1 from slates s
          where s.deadline > p_now and s.deadline <= p_now + interval '2 hours'
        ) or exists (
          select 1 from games g
          where not g.time_tbd and g.result = 'pending'
            and g.tip_time between p_now - interval '6 hours' and p_now
        ),
        'nextLock', (select min(s.deadline) from slates s where s.deadline > p_now),
        'conserve', %2$L = 'public' and coalesce(
          (select conserve from public.madness_scheduler_state where id), false
        )
      )
      from versions;
      $fn$;
      revoke all on function %1$I.contest_update_signal(timestamptz) from public, anon, authenticated;
      grant execute on function %1$I.contest_update_signal(timestamptz) to service_role;
    $sql$, target, target);
  end loop;
end $migration$;
