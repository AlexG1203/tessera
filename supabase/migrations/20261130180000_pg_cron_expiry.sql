-- 0025 pg_cron: the per-minute sweep lives in the database (decision R-09)
-- expire_holds() returns seats whose hold ran out even when nobody opens a page. It needs no HTTP call and no secret, so it works on any
-- hosting plan. Correctness never depends on it (every read applies lazy expiry); this is what puts stock back on sale on a quiet day.
-- The schedule is only created where pg_cron exists, so a database without the extension still migrates cleanly.
do $cron$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    -- replace any earlier schedule of the same name instead of stacking duplicates
    perform cron.unschedule(jobid) from cron.job where jobname = 'tessera-expire-holds';
    perform cron.schedule('tessera-expire-holds', '* * * * *', 'select public.expire_holds(200)');
  else
    raise notice 'pg_cron is not available here: holds are expired on read and by /api/internal/expire-holds only';
  end if;
end
$cron$;
