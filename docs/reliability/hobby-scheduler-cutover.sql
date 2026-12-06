-- Run only on Madness production project ugyimdqnyanmxayhdvje after verifying
-- migrations 043–049 and the matching Vercel revision with the batch worker live.
-- Reuses the existing Vault entries and does not change delivery mode or recipients.
begin;
set local lock_timeout = '5s';
do $cutover$
declare
  job record;
  new_job bigint;
  legacy_jobs constant text[] := array['madness-independent-workers','madness-schedule-sync','madness-retention'];
  new_jobs constant text[] := array['madness-due-worker','madness-database-retention'];
begin
  perform pg_advisory_xact_lock(hashtextextended('madness.scheduler.cutover', 0));
  if to_regprocedure('public.madness_dispatch_due_work()') is null
    or to_regprocedure('public.madness_scheduler_retention()') is null
    or to_regprocedure('public.madness_scheduler_health()') is null
    or to_regprocedure('public.set_madness_cpu_conserve(boolean)') is null
    or to_regprocedure('public.contest_update_signal(timestamptz)') is null
    or to_regprocedure('public.madness_launch_health(timestamptz)') is null
    or to_regprocedure('public.pick_game_side(public.picks,public.games)') is null
    or to_regprocedure('public.remove_unpicked_player(uuid,text,text)') is null
    or to_regprocedure('public.import_player_for_setup(text,text,text,text,boolean,text,text,timestamptz,text)') is null
    or position('madness_pending_grading' in pg_get_functiondef('public.contest_backup()'::regprocedure)) = 0
    or (select count(*) from pg_extension where extname in ('pg_cron','pg_net','supabase_vault')) <> 3 then
    raise exception 'Migrations 043–049 and the scheduler extensions must already be installed';
  end if;
  if exists (select 1 from cron.job where jobname = any(legacy_jobs || new_jobs) and username <> current_user) then
    raise exception 'Run the cutover as the existing cron owner';
  end if;
  if (select count(*) from vault.decrypted_secrets where name = 'madness_base_url') <> 1
     or not exists (select 1 from vault.decrypted_secrets where name = 'madness_base_url' and decrypted_secret = 'https://madness-cyan.vercel.app')
     or (select count(*) from vault.secrets where name = 'madness_cron_secret') <> 1 then
    raise exception 'Expected production Vault entries are missing or ambiguous';
  end if;

  -- Keep old definitions available to inspect. Cut over all HTTP jobs together.
  for job in select jobid from cron.job where jobname = any(legacy_jobs) and active loop
    perform cron.alter_job(job.jobid, active := false);
  end loop;
  new_job := cron.schedule('madness-due-worker', '* * * * *', 'select public.madness_dispatch_due_work()');
  perform cron.alter_job(new_job, active := true);
  new_job := cron.schedule('madness-database-retention', '0 12 * * *', 'select public.madness_scheduler_retention()');
  perform cron.alter_job(new_job, active := true);
  update public.madness_scheduler_state set enabled = true where id;

  if exists (select 1 from cron.job where jobname = any(legacy_jobs) and active)
    or (select count(*) from cron.job where jobname = any(new_jobs) and active) <> 2 then
    raise exception 'Scheduler cutover did not reach the expected state';
  end if;
end
$cutover$;
commit;

select jobname, schedule, active from cron.job
where jobname in ('madness-independent-workers','madness-schedule-sync','madness-retention','madness-due-worker','madness-database-retention')
order by jobname;
