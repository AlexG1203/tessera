-- 0022 events_bump_version: only a real edit moves the version
-- BUG FOUND BY THE BROWSER TEST: changing the lineup makes refresh_event_search_text() update events.search_text, and that
-- bookkeeping write bumped `version`, so the organizer's very next autosave was refused as "someone else changed this" although
-- nobody had. The version exists to detect other people's edits; derived columns must not count.
create or replace function public.events_bump_version()
returns trigger
language plpgsql
as $$
begin
  if (to_jsonb(new) - 'search_text' - 'version' - 'updated_at') = (to_jsonb(old) - 'search_text' - 'version' - 'updated_at') then
    new.version := old.version;          -- only derived data changed: not an edit
    return new;
  end if;
  new.version := old.version + 1;
  new.updated_at := public.app_now();
  return new;
end
$$;
select public.lock_function_privileges();
