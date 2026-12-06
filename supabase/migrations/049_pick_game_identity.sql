begin;

do $migration$
declare target text; patch record; ddl text; replacement text;
begin
 foreach target in array array['public', 'sandbox'] loop
  execute replace($schema$
   -- Saved IDs are authoritative. Historical picks without IDs may use an
   -- abbreviation only if it identifies exactly one side on that slate.
   create or replace function __S__.pick_game_side(p __S__.picks, g __S__.games)
   returns text language sql stable set search_path = pg_catalog as $fn$
    select case
      when p.slate_id <> g.slate_id or (p.game_id is not null and p.game_id <> g.id) then null
      when p.team_id is not null and p.team_id = g.home_team_id and p.team_id is distinct from g.away_team_id then 'home'
      when p.team_id is not null and p.team_id = g.away_team_id and p.team_id is distinct from g.home_team_id then 'away'
      when p.team_id is not null then null
      when g.home_team = g.away_team then null
      when p.game_id is null and exists (
        select 1 from __S__.games other
        where other.slate_id = g.slate_id and other.id <> g.id and p.team in (other.home_team, other.away_team)
      ) then null
      when p.team = g.home_team then 'home'
      when p.team = g.away_team then 'away'
    end
   $fn$;

   create or replace function __S__.pick_won(p __S__.picks, g __S__.games)
   returns boolean language sql stable set search_path = pg_catalog as $fn$
     select case __S__.pick_game_side(p,g) when 'home' then g.result='home_win'
       when 'away' then g.result='away_win' else false end
   $fn$;

   create or replace function __S__.pick_lost(p __S__.picks, g __S__.games)
   returns boolean language sql stable set search_path = pg_catalog as $fn$
     select case __S__.pick_game_side(p,g) when 'home' then g.result in ('away_win','tie')
       when 'away' then g.result in ('home_win','tie') else false end
   $fn$;

   create or replace function __S__.known_pick_team_id(p __S__.picks)
   returns text language sql stable set search_path = pg_catalog as $fn$
     select coalesce(p.team_id, (
       select case __S__.pick_game_side(p,g) when 'home' then g.home_team_id when 'away' then g.away_team_id end
       from __S__.games g
       where g.slate_id = p.slate_id and __S__.pick_game_side(p,g) is not null
       limit 1
     ))
   $fn$;
   revoke all on function __S__.pick_game_side(__S__.picks,__S__.games),
     __S__.pick_won(__S__.picks,__S__.games), __S__.pick_lost(__S__.picks,__S__.games),
     __S__.known_pick_team_id(__S__.picks) from public, anon, authenticated;
   grant execute on function __S__.pick_game_side(__S__.picks,__S__.games),
     __S__.pick_won(__S__.picks,__S__.games), __S__.pick_lost(__S__.picks,__S__.games),
     __S__.known_pick_team_id(__S__.picks) to service_role;
  $schema$, '__S__', target);

  -- Patch the installed definitions so the later Elite Eight exceptions,
  -- result correction rules and idempotency semantics remain in force.
  for patch in select * from (values
   ('enforce_pick_integrity()', $old$((pp.team = g.home_team and g.result in ('away_win', 'tie')) or
           (pp.team = g.away_team and g.result in ('home_win', 'tie')))$old$, '__S__.pick_lost(pp,g)'),
   ('enforce_pick_integrity()', 'select g.id,case when g.home_team=new.team',
     $new$if (select count(*) from __S__.games where slate_id=new.slate_id and new.team in(home_team,away_team)) <> 1
          or exists(select 1 from __S__.games where slate_id=new.slate_id and home_team=new.team and away_team=new.team)
        then raise exception 'Team identity is ambiguous'; end if;
        select g.id,case when g.home_team=new.team$new$),
   ('enforce_pick_integrity()', 'pp.team_id=new.team_id', '__S__.known_pick_team_id(pp)=new.team_id'),
   ('can_pick_early(uuid,uuid)', $old$((p.team=g.home_team and g.result='home_win')or(p.team=g.away_team and g.result='away_win'))$old$, '__S__.pick_won(p,g)'),
   ('entry_has_loss(uuid)', $old$((pp.team=g.home_team and g.result in('away_win','tie')) or (pp.team=g.away_team and g.result in('home_win','tie')))$old$, '__S__.pick_lost(pp,g)'),
   ('entry_has_loss(uuid)', 'g.slate_id=pp.slate_id and pp.team in(g.home_team,g.away_team)', 'g.slate_id=pp.slate_id and __S__.pick_game_side(pp,g) is not null'),
   ('regrade_slate(uuid,uuid[])', $old$((pp.team=g.home_team and g.result in('away_win','tie')) or (pp.team=g.away_team and g.result in('home_win','tie')))$old$, '__S__.pick_lost(pp,g)'),
   ('regrade_slate(uuid,uuid[])', $old$((p.team=g.home_team and g.result in('away_win','tie')) or (p.team=g.away_team and g.result in('home_win','tie')))$old$, '__S__.pick_lost(p,g)'),
   ('regrade_slate(uuid,uuid[])', 'pp.team in(g.home_team,g.away_team)', '__S__.pick_game_side(pp,g) is not null'),
   ('regrade_slate(uuid,uuid[])', 'and not __S__.entry_has_loss(pl.id) then',
     $new$and not __S__.entry_has_loss(pl.id)
    and not exists (
      select 1 from __S__.picks unresolved
      where unresolved.player_id=pl.id and unresolved.slate_id=p_slate and not unresolved.loss_excused
        and not exists (select 1 from __S__.games candidate
          where candidate.slate_id=p_slate and __S__.pick_game_side(unresolved,candidate) is not null)
    ) then$new$),
   ('void_game(uuid,text,text)', 'update __S__.picks set loss_excused=true where slate_id=g.slate_id and team in(g.home_team,g.away_team) and not loss_excused returning id',
     'update __S__.picks p set loss_excused=true where p.slate_id=g.slate_id and __S__.pick_game_side(p,g) is not null and not p.loss_excused returning p.id'),
   ('pick_impact(uuid)', 'from __S__.picks where slate_id=g.slate_id and team=g.home_team', $new$from __S__.picks p where p.slate_id=g.slate_id and __S__.pick_game_side(p,g)='home'$new$),
   ('pick_impact(uuid)', 'from __S__.picks where slate_id=g.slate_id and team=g.away_team', $new$from __S__.picks p where p.slate_id=g.slate_id and __S__.pick_game_side(p,g)='away'$new$),
   ('pick_impact(uuid)', 'pp.team=g.home_team', $new$__S__.pick_game_side(pp,g)='home'$new$),
   ('pick_impact(uuid)', 'pp.team=g.away_team', $new$__S__.pick_game_side(pp,g)='away'$new$),
   ('activate_ready_slate(uuid,uuid,uuid[],boolean)', 'pp.team in (g.home_team,g.away_team)', '__S__.pick_game_side(pp,g) is not null'),
   ('activate_ready_slate(uuid,uuid,uuid[],boolean)', $old$((pp.team=g.home_team and g.result in ('away_win','tie')) or (pp.team=g.away_team and g.result in ('home_win','tie')))$old$, '__S__.pick_lost(pp,g)'),
   ('finish_march_2027(uuid)', 'p.team in(g.home_team,g.away_team)', '__S__.pick_game_side(p,g) is not null'),
   ('finish_march_2027(uuid)', $old$(g.result='tie' or (g.result='home_win' and p.team=g.away_team) or (g.result='away_win' and p.team=g.home_team))$old$, '__S__.pick_lost(p,g)'),
   ('finish_march_2027(uuid)', $old$((p.team=g.home_team and g.result='home_win') or (p.team=g.away_team and g.result='away_win'))$old$, '__S__.pick_won(p,g)')
  ) as patches(signature, before_sql, after_sql) loop
    select pg_get_functiondef(to_regprocedure(target || '.' || patch.signature)) into ddl;
    replacement := replace(patch.after_sql, '__S__', target);
    if ddl is null then raise exception 'Missing function: %.%', target, patch.signature; end if;
    if strpos(ddl, replacement) > 0 then continue; end if;
    if strpos(ddl, replace(patch.before_sql, '__S__', target)) = 0 then
      raise exception 'Unexpected function definition: %.%', target, patch.signature;
    end if;
    execute replace(ddl, replace(patch.before_sql, '__S__', target), replacement);
  end loop;
 end loop;
end
$migration$;

notify pgrst, 'reload schema';
commit;
