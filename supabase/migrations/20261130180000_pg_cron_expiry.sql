-- 0025 pg_cron: the per-minute sweep lives in the database (decision R-09)
-- expire_holds() returns seats whose hold ran out even when nobody opens a page. It needs no HTTP call and no secret, so it works on any
-- hosting plan. Correctness never depends on it (every read applies lazy expiry); this is what puts stock back on sale on a quiet day.
--
-- This is an OPTIMISATION, so it must never be able to stop a deployment. "Available" is not "usable": on a hosted database the extension can be
-- listed but need switching on, sit in another schema, or refuse to be created from this role or database. So the whole step is guarded: any
-- failure (not just a missing extension) becomes a notice and the migration still succeeds. Holds are then released when read and by
-- /api/internal/expire-holds, exactly as they are on a database without pg_cron.
do $cron$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      create extension if not exists pg_cron;
      -- replace any earlier schedule of the same name instead of stacking duplicates
      perform cron.unschedule(jobid) from cron.job where jobname = 'tessera-expire-holds';
      perform cron.schedule('tessera-expire-holds', '* * * * *', 'select public.expire_holds(200)');
    exception when others then
      raise notice 'pg_cron could not be set up here (%): holds are expired on read and by /api/internal/expire-holds only', sqlerrm;
    end;
  else
    raise notice 'pg_cron is not available here: holds are expired on read and by /api/internal/expire-holds only';
  end if;
end
$cron$;
