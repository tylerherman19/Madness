create or replace function public.madness_scheduler_health() returns jsonb
language sql stable security definer set search_path = pg_catalog
as $function$
  select jsonb_build_object(
    'enabled', state.enabled,
    'overdue', case when state.enabled then to_jsonb(array(
      select 'worker-scheduler-stale'
        where state.last_tick_at is null or state.last_tick_at < statement_timestamp() - interval '4 minutes'
      union all
      select 'worker-overdue:' || job.key
      from jsonb_each_text(state.due_since) as job
      left join public.operation_runs op on op.key = 'recurring:' || job.key
      where greatest(job.value::timestamptz, op.last_success_at) < statement_timestamp() - case
        when job.key in ('schedule', 'integrity') then interval '75 minutes'
        else interval '10 minutes'
      end
      order by 1
    )) else '[]'::jsonb end
  )
  from public.madness_scheduler_state state
  where state.id
$function$;

create or replace function public.set_madness_cpu_conserve(p_enabled boolean) returns boolean
language plpgsql security definer set search_path = pg_catalog
as $function$
declare
  effective_mode boolean;
begin
  if p_enabled is null then raise exception 'A CPU mode is required'; end if;
  update public.madness_scheduler_state
  set conserve = p_enabled
  where id
  returning conserve into strict effective_mode;
  return effective_mode;
end;
$function$;

revoke all on function public.madness_scheduler_health() from public, anon, authenticated;
revoke all on function public.set_madness_cpu_conserve(boolean) from public, anon, authenticated;
grant execute on function public.madness_scheduler_health() to service_role;
grant execute on function public.set_madness_cpu_conserve(boolean) to service_role;
