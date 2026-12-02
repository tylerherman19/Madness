begin;

-- Preserve pending grading with its source slates. Scheduler dispatch state is
-- deployment-local: a restore must start disabled without stale HTTP IDs,
-- retry clocks or hosted cron state. The contest update signal has no table.
create or replace function public.contest_backup()
returns jsonb language plpgsql security definer set search_path = pg_catalog as $fn$
declare
  backup_tables text[] := array['teams','pools','slates','players','games','picks','audit_log','notification_outbox','contest_archives','revoked_sessions','operation_runs','email_suppressions','delivery_settings','email_campaigns','campaign_recipients','notification_attempts','provider_events','pick_revisions','pick_requests','rule_versions','integrity_checks','incidents','madness_pending_grading'];
  t text;
  rows jsonb;
  result jsonb := '{}'::jsonb;
  columns jsonb := '{}'::jsonb;
  definition jsonb;
begin
  foreach t in array array['rate_limits','clock','player_accounts','notification_preferences','push_devices'] loop
    if to_regclass(format('public.%I', t)) is not null then
      backup_tables := array_append(backup_tables, t);
    end if;
  end loop;
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'
      and table_name <> 'madness_scheduler_state' and table_name <> all(backup_tables)
  ) then
    raise exception 'Unrecognized application table; extend backup coverage before continuing';
  end if;
  foreach t in array backup_tables loop
    execute format('lock table public.%I in share mode', t);
  end loop;
  foreach t in array backup_tables loop
    execute format('select coalesce(jsonb_agg(to_jsonb(r)),''[]''::jsonb) from public.%I r', t) into rows;
    result := result || jsonb_build_object(t, rows);
    select jsonb_agg(jsonb_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod)) order by a.attnum)
      into definition from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = t and a.attnum > 0 and not a.attisdropped;
    columns := columns || jsonb_build_object(t, definition);
  end loop;
  return jsonb_build_object('version', 2, 'schema', 'public', 'created_at', clock_timestamp(), 'tables', result, 'columns', columns);
end
$fn$;

revoke all on function public.contest_backup() from public, anon, authenticated;
grant execute on function public.contest_backup() to service_role;

notify pgrst, 'reload schema';
commit;
