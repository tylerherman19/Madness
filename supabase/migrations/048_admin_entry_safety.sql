begin;

do $migration$
declare target text;
begin
 foreach target in array array['public', 'sandbox'] loop
  execute replace($schema$
   create or replace function __SCHEMA__.remove_unpicked_player(p_player uuid, p_reason text, p_actor text)
   returns text language plpgsql set search_path = pg_catalog as $fn$
   declare player __SCHEMA__.players%rowtype; reason text := btrim(coalesce(p_reason, ''));
   begin
    if length(reason) not between 3 and 500 then raise exception 'Invalid deletion reason'; end if;
    -- All supported pick writers take the same player lock before inserting.
    select * into player from __SCHEMA__.players where id = p_player for update;
    if not found then return 'not_found'; end if;
    if exists (select 1 from __SCHEMA__.picks where player_id = p_player) then
      return 'has_picks';
    end if;
    delete from __SCHEMA__.players where id = p_player;
    insert into __SCHEMA__.audit_log(event_type, actor, player_id, player_name, message, details)
    values ('player-deleted', 'admin', p_player, player.full_name, 'Admin deleted ' || player.full_name || ': ' || reason,
      jsonb_build_object('reason', reason, 'status', player.status, 'admin_session', p_actor));
    return 'deleted';
   end
   $fn$;

   create or replace function __SCHEMA__.import_player_for_setup(
     p_name text, p_email text, p_phone text, p_venmo text, p_paid boolean,
     p_unusable_hash text, p_token_hash text, p_expires timestamptz, p_actor text
   ) returns text language plpgsql set search_path = pg_catalog as $fn$
   declare player_id uuid;
   begin
    insert into __SCHEMA__.players(full_name, email, phone, venmo_handle, paid, status, pin_hash)
    values (p_name, lower(btrim(p_email)), nullif(p_phone, ''), nullif(p_venmo, ''), p_paid, 'alive', p_unusable_hash)
    on conflict do nothing returning id into player_id;
    if player_id is null then return 'duplicate'; end if;
    perform __SCHEMA__.issue_password_reset_link(player_id, p_token_hash, p_expires, p_actor);
    return 'created';
   end
   $fn$;

   revoke all on function __SCHEMA__.remove_unpicked_player(uuid,text,text),
     __SCHEMA__.import_player_for_setup(text,text,text,text,boolean,text,text,timestamptz,text) from public, anon, authenticated;
   grant execute on function __SCHEMA__.remove_unpicked_player(uuid,text,text),
     __SCHEMA__.import_player_for_setup(text,text,text,text,boolean,text,text,timestamptz,text) to service_role;
  $schema$, '__SCHEMA__', target);
 end loop;
end
$migration$;

notify pgrst, 'reload schema';
commit;
