-- Let an organizer enter or correct a player's complete Elite Eight pair.
-- Like the one-day organizer pick, this works after the lock, needs a reason,
-- and is recorded against the organizer. Players keep using
-- save_march_2027_elite_pair, which this migration does not change.
begin;
set local lock_timeout='5s';
do $migration$
declare s text;
begin
foreach s in array array['public','sandbox'] loop
 execute replace($sql$
 create or replace function __S__.admin_save_march_2027_elite_pair(p_player uuid,p_request uuid,p_pair jsonb,p_admin_actor text,p_reason text) returns jsonb
 language plpgsql set search_path=__S__,pg_catalog as $fn$
 declare prior __S__.pick_requests%rowtype; request_body jsonb; anchor uuid; chosen jsonb; saved jsonb; result jsonb:='[]'; existing integer;
 begin
  if length(btrim(coalesce(p_admin_actor,'')))=0 then raise exception 'Administrator identity is required'; end if;
  if length(btrim(coalesce(p_reason,'')))<3 then raise exception 'Administrator correction requires a reason'; end if;
  if p_request is null or jsonb_typeof(p_pair) is distinct from 'array' or jsonb_array_length(p_pair)<>2 then
   raise exception 'Choose exactly two Elite Eight teams before submitting';
  end if;
  if (select count(distinct x->>'team') from jsonb_array_elements(p_pair) x)<>2 then
   raise exception 'Choose two different Elite Eight teams';
  end if;
  perform 1 from __S__.players where id=p_player for update;
  if not found then raise exception 'Entry not found'; end if;
  request_body:=jsonb_build_object('pair',p_pair,'actor',p_admin_actor,'reason',p_reason);
  select * into prior from __S__.pick_requests where player_id=p_player and request_id=p_request;
  if found then
   if prior.request is distinct from request_body then raise exception 'Request ID reused with different selections'; end if;
   return prior.receipt;
  end if;
  perform 1 from __S__.pools where is_active and status in ('open','live') and season_year=2027 and competition_mode='march-madness' for share;
  if not found then raise exception 'Elite Eight picks are not open'; end if;
  anchor:=__S__.march_2027_elite_anchor((p_pair->0->>'slate_id')::uuid);
  if anchor is null or __S__.march_2027_elite_anchor((p_pair->1->>'slate_id')::uuid) is distinct from anchor
      or not __S__.march_2027_elite_ready(anchor) then raise exception 'Both Elite Eight schedules are required'; end if;
  perform 1 from __S__.slates where id in (anchor,(p_pair->0->>'slate_id')::uuid,(p_pair->1->>'slate_id')::uuid) order by id for share;
  if not exists(select 1 from __S__.slates d where d.is_active and __S__.march_2027_elite_anchor(d.id)=anchor) then
   raise exception 'The Elite Eight is not the active round';
  end if;
  -- The pair trigger lets an organizer write past a loss inside the pair, for
  -- late assignment. A correction must not replace a pick that already lost.
  if exists(select 1 from __S__.picks p join __S__.games g on g.slate_id=p.slate_id
    where p.player_id=p_player and not p.loss_excused and __S__.pick_lost(p,g)) then
   raise exception 'A previous pick lost; entry is ineligible';
  end if;
  select count(*) into existing from __S__.picks p where p.player_id=p_player and __S__.march_2027_elite_anchor(p.slate_id)=anchor;
  if existing not in (0,2) or (select count(distinct x->>'pick_id') from jsonb_array_elements(p_pair) x)<>existing then
   raise exception 'The saved Elite Eight picks changed. Refresh before submitting';
  end if;
  for chosen in select value from jsonb_array_elements(p_pair) loop
   saved:=__S__.save_pick(p_player,(chosen->>'slate_id')::uuid,chosen->>'team',gen_random_uuid(),
    (chosen->>'pick_id')::uuid,(chosen->>'expected')::timestamptz,p_admin_actor,p_reason);
   result:=result||jsonb_build_array(saved->'pick');
  end loop;
  saved:=jsonb_build_object('picks',result,'deadline',__S__.march_2027_pick_deadline(anchor),'requestId',p_request);
  insert into __S__.pick_requests(player_id,request_id,request,receipt) values(p_player,p_request,request_body,saved);
  return saved;
 end $fn$;
 revoke all on function __S__.admin_save_march_2027_elite_pair(uuid,uuid,jsonb,text,text) from public,anon,authenticated;
 grant execute on function __S__.admin_save_march_2027_elite_pair(uuid,uuid,jsonb,text,text) to service_role;
 $sql$,'__S__',s);
end loop;
end $migration$;
notify pgrst,'reload schema';
commit;
