-- Stop scheduler dispatch before changing the application or reopening the site.
-- Also stops the prior fan-out if the new cutover has not been run yet.
begin;
set local lock_timeout = '5s';
do $pause$
declare job record;
begin
  perform pg_advisory_xact_lock(hashtextextended('madness.scheduler.cutover', 0));
  if to_regclass('public.madness_scheduler_state') is not null then
    update public.madness_scheduler_state set enabled = false, due_since = '{}'::jsonb where id;
  end if;
  for job in select jobid from cron.job where active and jobname in
    ('madness-independent-workers','madness-schedule-sync','madness-retention','madness-due-worker','madness-database-retention') loop
    perform cron.alter_job(job.jobid, active := false);
  end loop;
end
$pause$;
commit;

select jobname, schedule, active from cron.job
where jobname in ('madness-independent-workers','madness-schedule-sync','madness-retention','madness-due-worker','madness-database-retention')
order by jobname;
