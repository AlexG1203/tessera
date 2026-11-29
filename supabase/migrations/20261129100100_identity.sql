-- 0002 identity
-- Identity is separate from permissions (blueprint §10, decision R-02).
--   auth.users + profiles       = who someone is
--   organization_members        = what they may do in an organization (owner | manager | viewer)
--   event_staff (migration 0003)= what they may do at one event's door (scanner | lead)
--   profiles.is_platform_admin  = service-role-only flag, no UI in the prototype
-- There is deliberately NO global role column anywhere.

create table public.profiles (
  id                uuid primary key references auth.users (id) on delete cascade,
  display_name      text not null check (length(btrim(display_name)) between 1 and 80),
  email             text,
  city              text,
  preferences       jsonb not null default '{}'::jsonb,
  is_platform_admin boolean not null default false,
  created_at        timestamptz not null default public.app_now(),
  updated_at        timestamptz not null default public.app_now()
);
alter table public.profiles enable row level security;

create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- profiles_protect: id, email and is_platform_admin can only be changed by the service role,
-- as a second line of defence behind column privileges (added with the RLS migration).
create or replace function public.profiles_protect()
returns trigger
language plpgsql
as $$
begin
  if current_user <> 'service_role' and current_user <> 'postgres' and current_user <> 'supabase_admin' then
    if new.id is distinct from old.id
       or new.email is distinct from old.email
       or new.is_platform_admin is distinct from old.is_platform_admin then
      raise exception 'forbidden' using errcode = 'TS403';
    end if;
  end if;
  return new;
end
$$;
create trigger profiles_protect before update on public.profiles
  for each row execute function public.profiles_protect();

-- A profile row is created for every auth user. Display name comes from sign-up metadata, falling back to the e-mail prefix.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles (id, display_name, email)
  values (
    new.id,
    left(coalesce(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1), 'Guest'), 80),
    lower(new.email)
  )
  on conflict (id) do nothing;
  return new;
end
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create table public.organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) between 2 and 80),
  slug        text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description text,
  logo_url    text,
  status      text not null default 'active' check (status in ('active', 'suspended')),
  created_at  timestamptz not null default public.app_now()
);
alter table public.organizations enable row level security;

create table public.organization_members (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  role            text not null check (role in ('owner', 'manager', 'viewer')),
  created_at      timestamptz not null default public.app_now(),
  primary key (organization_id, user_id)
);
create index organization_members_user_idx on public.organization_members (user_id);
alter table public.organization_members enable row level security;

-- RLS helper: is the CURRENT user (auth.uid()) a member of the organization, optionally with one of the roles?
-- SECURITY DEFINER so policies on other tables can call it without needing read access to organization_members.
create or replace function public.is_org_member(p_org uuid, p_roles text[] default null)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
      from public.organization_members m
     where m.organization_id = p_org
       and m.user_id = auth.uid()
       and (p_roles is null or m.role = any (p_roles))
  )
$$;
grant execute on function public.is_org_member(uuid, text[]) to anon, authenticated, service_role;

grant execute on function public.handle_new_user() to service_role;
grant execute on function public.profiles_protect() to service_role;

select public.lock_function_privileges();
grant execute on function public.is_org_member(uuid, text[]) to anon, authenticated;
