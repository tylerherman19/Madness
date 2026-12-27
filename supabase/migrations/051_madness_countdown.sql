-- Lets the organizer switch the pool to 2027 March Madness before March, and back.
--
-- The switch opens a separate March pool with status 'upcoming'. While it waits
-- there is no active pick day: the site is a login and countdown page, entries
-- can register, and nothing is picked, assigned or graded. Once all 16 Round of
-- 64 games for March 18 are verified, open_march_2027 turns picks on.
begin;
set local lock_timeout = '5s';
do $migration$
declare s text;
begin
foreach s in array array['public','sandbox'] loop
 execute replace($sql$
 -- No pick day can open while the tournament is still waiting. A day stored by a
 -- schedule sync meanwhile is kept, but never becomes the active day by itself.
 create or replace function __S__.guard_march_2027_slate() returns trigger
 language plpgsql set search_path=__S__,pg_catalog as $fn$
 declare waiting boolean;
 begin
  if new.is_active then
   select status='upcoming' into waiting from __S__.pools
    where is_active and competition_mode='march-madness' and season_year=2027;
   if found then
    if waiting and tg_op='INSERT' then new.is_active:=false; return new; end if;
    if tg_op='INSERT' then return new; end if; -- its games are stored after the day
    if waiting then raise exception 'March Madness has not opened yet. Picks open once the March 18 games are confirmed'; end if;
    if new.season_year<>2027 or __S__.march_2027_round(new.slate_date) is null
       or not exists(select 1 from __S__.games where slate_id=new.id)
       or exists(select 1 from __S__.games where slate_id=new.id and __S__.canonical_round(round_label) is distinct from __S__.march_2027_round(new.slate_date))
    then raise exception 'This slate is outside the 2027 tournament schedule'; end if;
   end if;
  end if;
  return new;
 end $fn$;
 drop trigger if exists slates_march_2027_schedule on __S__.slates;
 create trigger slates_march_2027_schedule before insert or update of is_active on __S__.slates
 for each row execute function __S__.guard_march_2027_slate();

 -- Registration is open for the whole countdown, then closes at the first lock.
 create or replace function __S__.march_2027_welcome() returns trigger
 language plpgsql set search_path=__S__,pg_catalog as $fn$
 declare cfg __S__.pools%rowtype; is_open boolean;
 begin
  select * into cfg from __S__.pools where is_active for share;
  if cfg.season_year=2027 and cfg.competition_mode='march-madness' then
   if cfg.status='upcoming' then
    is_open:=__S__.contest_now()<timestamptz '2027-03-18 12:00 America/New_York';
   else
    is_open:=cfg.status in ('open','live') and exists(
     select 1 from __S__.slates d where d.season_year=2027 and d.slate_date=date '2027-03-18'
      and __S__.march_2027_pick_deadline(d.id)>__S__.contest_now());
   end if;
   if not is_open then raise exception '2027 tournament registration has closed'; end if;
   insert into __S__.notification_outbox(event_key,kind,player_id,recipient,payload,priority)
   values('march-2027-welcome:'||new.id,'welcome',new.id,new.email,jsonb_build_object('name',new.full_name),25)
   on conflict(event_key) do nothing;
  end if;
  return new;
 end $fn$;

 -- Entries carry over when nobody has picked. Once there are picks or
 -- eliminations the old contest must be archived (p_archive) and everyone
 -- registers again. Returns {ok:false,entries,picks} when that is needed.
 -- Going back needs p_open_day, a day whose picks have not locked: a pool with no
 -- active day would adopt the next stored one, and assign picks if it had locked.
 create or replace function __S__.switch_madness_mode(p_expected_pool_id uuid,p_mode text,p_archive boolean,p_open_day uuid,p_admin_session text)
 returns jsonb language plpgsql set search_path=__S__,pg_catalog as $fn$
 declare cfg __S__.pools%rowtype; new_pool uuid; archive_id uuid; saved jsonb; entries integer; pick_count integer; used boolean;
 begin
  -- One transaction; racing sign-ups, picks and jobs finish first or wait.
  lock table __S__.players,__S__.pools,__S__.slates,__S__.games,__S__.picks,__S__.notification_outbox in exclusive mode;
  select * into cfg from __S__.pools where is_active;
  if not found or cfg.id<>p_expected_pool_id then raise exception 'The active contest changed. Refresh and try again'; end if;
  if p_mode not in ('regular-season','march-madness') then raise exception 'Unknown competition format'; end if;
  if cfg.competition_mode=p_mode then raise exception 'The pool is already in this mode. Refresh the page'; end if;

  if p_mode='regular-season' then
   if cfg.season_year<>2027 or cfg.status<>'upcoming' then
    raise exception 'The tournament has already opened, so it cannot go back to the regular season';
   end if;
   if not exists(select 1 from __S__.slates d where d.id=p_open_day and d.season_year=2027
      and least(d.locks_at,(select min(tip_time) from __S__.games where slate_id=d.id and not time_tbd))>__S__.contest_now()) then
    raise exception 'Choose a game day whose picks are still open';
   end if;
   delete from __S__.pools where id=cfg.id;
   update __S__.pools set is_active=true,status='live',updated_at=clock_timestamp()
    where id=(select id from __S__.pools where competition_mode='regular-season' and season_year=2027 order by updated_at desc,id limit 1)
    returning id into new_pool;
   if new_pool is null then
    insert into __S__.pools(name,competition_mode,status,season_year,is_active)
    values(cfg.name,'regular-season','live',2027,true) returning id into new_pool;
   end if;
   perform __S__.activate_slate(p_open_day);
  else
   if cfg.season_year<>2027 then raise exception 'Set the season to 2027 first'; end if;
   if __S__.contest_now()>=timestamptz '2027-03-18 12:00 America/New_York' then
    raise exception 'The 2027 tournament has already tipped off';
   end if;
   if exists(select 1 from __S__.pools where competition_mode='march-madness' and season_year=2027) then
    raise exception 'The 2027 tournament already exists';
   end if;
   select count(*) into entries from __S__.players;
   select count(*) into pick_count from __S__.picks;
   used:=pick_count>0 or exists(select 1 from __S__.players where status<>'alive');
   if used and not coalesce(p_archive,false) then
    return jsonb_build_object('ok',false,'entries',entries,'picks',pick_count);
   end if;
   if used then
    select jsonb_build_object('pool',to_jsonb(cfg),
     'players',(select coalesce(jsonb_agg(to_jsonb(p)),'[]'::jsonb) from __S__.players p),
     'picks',(select coalesce(jsonb_agg(to_jsonb(p)),'[]'::jsonb) from __S__.picks p),
     'slates',(select coalesce(jsonb_agg(to_jsonb(d)),'[]'::jsonb) from __S__.slates d),
     'games',(select coalesce(jsonb_agg(to_jsonb(g)),'[]'::jsonb) from __S__.games g),
     'notifications',(select coalesce(jsonb_agg(to_jsonb(n)),'[]'::jsonb) from __S__.notification_outbox n)) into saved;
    insert into __S__.contest_archives(pool_id,snapshot,reason) values(cfg.id,saved,'Switched to March Madness') returning id into archive_id;
    delete from __S__.picks;
    delete from __S__.players;
   end if;
   update __S__.notification_outbox set status='review' where status='pending' and (used or kind='reminder');
   update __S__.slates set is_active=false where is_active;
   update __S__.pools set is_active=false,status='archived',updated_at=clock_timestamp() where id=cfg.id;
   insert into __S__.pools(name,competition_mode,status,season_year,starts_on,pick_frequency,
     pick_deadline_rule,team_reuse_rule,auto_pick_behavior,tiebreaker,is_active)
   values(cfg.name,'march-madness','upcoming',2027,date '2027-03-18','every-game-day',
     'first-tip','once-per-pool','highest-seed','seed-total',true) returning id into new_pool;
  end if;
  insert into __S__.audit_log(event_type,actor,message,details) values('pool-config-updated','admin',
   case when p_mode='march-madness' then 'Admin switched to March Madness: countdown until March 18' else 'Admin switched back to Regular Season' end,
   jsonb_build_object('previous_pool_id',cfg.id,'pool_id',new_pool,'archive_id',archive_id,'admin_session',p_admin_session));
  return jsonb_build_object('ok',true,'pool_id',new_pool,'archive_id',archive_id);
 end $fn$;

 -- Ends the countdown. Returns false, changing nothing, until March 18 is verified.
 create or replace function __S__.open_march_2027(p_slate uuid,p_actor text) returns boolean
 language plpgsql set search_path=__S__,pg_catalog as $fn$
 declare cfg __S__.pools%rowtype;
 begin
  select * into cfg from __S__.pools where is_active for update;
  if not found or cfg.season_year<>2027 or cfg.competition_mode<>'march-madness' or cfg.status<>'upcoming' then return false; end if;
  if not __S__.march_2027_opening_ready(p_slate)
     or exists(select 1 from __S__.games where slate_id=p_slate and (home_team ilike 'TBD%' or away_team ilike 'TBD%'))
     or coalesce(__S__.march_2027_pick_deadline(p_slate)<=__S__.contest_now(),true) then return false; end if;
  update __S__.pools set status='open',updated_at=clock_timestamp() where id=cfg.id;
  update __S__.slates set auto_assign_completed_at=null,auto_assign_claimed_at=null where id=p_slate;
  perform __S__.activate_slate(p_slate);
  insert into __S__.audit_log(event_type,actor,message,details) values('pool-config-updated',p_actor,
   'March Madness opened: picks are open for March 18',jsonb_build_object('pool_id',cfg.id,'slate_id',p_slate));
  return true;
 end $fn$;

 revoke all on function __S__.guard_march_2027_slate(),__S__.march_2027_welcome(),
  __S__.switch_madness_mode(uuid,text,boolean,uuid,text),__S__.open_march_2027(uuid,text) from public,anon,authenticated;
 grant execute on function __S__.guard_march_2027_slate(),__S__.march_2027_welcome(),
  __S__.switch_madness_mode(uuid,text,boolean,uuid,text),__S__.open_march_2027(uuid,text) to service_role;
 $sql$,'__S__',s);
end loop;
end $migration$;
notify pgrst,'reload schema';
commit;
