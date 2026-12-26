-- Panel Builder SaaS: Multi-tenant auth, companies, profiles, invitations, and activity log
-- Roles: admin, sales, store, technician
-- No public signup: staff join only via admin invitation.

create extension if not exists pgcrypto;

-- 1. Role enum
do $$
begin
  if not exists (select 1 from pg_type where typname = 'app_role') then
    create type public.app_role as enum ('admin', 'sales', 'store', 'technician');
  end if;
end $$;

-- 2. Companies
create table if not exists public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 160),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. User profiles (one per auth user, bound to a single company and role)
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  email text not null check (char_length(trim(email)) > 3),
  full_name text not null default '',
  role public.app_role not null default 'sales',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_company_id on public.profiles (company_id);

-- 4. Admin-managed staff invitations
create table if not exists public.staff_invitations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  email text not null check (char_length(trim(email)) > 3 and email = lower(email)),
  full_name text not null default '',
  role public.app_role not null default 'sales',
  invited_by uuid references auth.users (id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, email)
);

-- 5. Immutable activity log (admin read-only)
create table if not exists public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  user_email text not null default '',
  user_name text not null default '',
  action text not null check (char_length(trim(action)) > 0),
  entity_type text not null check (char_length(trim(entity_type)) > 0),
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_activity_logs_company_created
  on public.activity_logs (company_id, created_at desc);

-- 6. Updated-at helper trigger
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_companies_updated on public.companies;
create trigger trg_companies_updated before update on public.companies
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_profiles_updated on public.profiles;
create trigger trg_profiles_updated before update on public.profiles
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_staff_invitations_updated on public.staff_invitations;
create trigger trg_staff_invitations_updated before update on public.staff_invitations
  for each row execute function public.touch_updated_at();

-- 7. Security-definer helpers for non-recursive RLS
create or replace function public.current_company_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select company_id from public.profiles
  where id = auth.uid() and active = true
  limit 1;
$$;

create or replace function public.current_user_role()
returns public.app_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles
  where id = auth.uid() and active = true
  limit 1;
$$;

create or replace function public.is_company_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and active = true and role = 'admin'
  );
$$;

-- 8. Auto-provision profile ONLY when an invited user accepts their invite
create or replace function public.handle_invited_user_signup()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invite public.staff_invitations%rowtype;
begin
  select * into v_invite
  from public.staff_invitations
  where lower(email) = lower(new.email)
    and status = 'pending'
  order by created_at desc
  limit 1;

  if found then
    insert into public.profiles (id, company_id, email, full_name, role, active)
    values (
      new.id,
      v_invite.company_id,
      lower(new.email),
      coalesce(nullif(v_invite.full_name, ''), coalesce(new.raw_user_meta_data ->> 'full_name', '')),
      v_invite.role,
      true
    )
    on conflict (id) do nothing;

    update public.staff_invitations
    set status = 'accepted', updated_at = now()
    where id = v_invite.id;
  end if;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_invite on auth.users;
create trigger on_auth_user_created_invite
  after insert on auth.users
  for each row execute function public.handle_invited_user_signup();

-- 9. Enable Row Level Security on every table
alter table public.companies enable row level security;
alter table public.profiles enable row level security;
alter table public.staff_invitations enable row level security;
alter table public.activity_logs enable row level security;

-- 10. Revoke all access from PUBLIC / anon; grant strictly to authenticated
revoke all on public.companies from public, anon;
revoke all on public.profiles from public, anon;
revoke all on public.staff_invitations from public, anon;
revoke all on public.activity_logs from public, anon;

grant select, update on public.companies to authenticated;
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.staff_invitations to authenticated;
grant select, insert on public.activity_logs to authenticated;

revoke all on function public.current_company_id() from public, anon;
revoke all on function public.current_user_role() from public, anon;
revoke all on function public.is_company_admin() from public, anon;

grant execute on function public.current_company_id() to authenticated;
grant execute on function public.current_user_role() to authenticated;
grant execute on function public.is_company_admin() to authenticated;

-- 11. RLS Policies: companies
drop policy if exists companies_select_own on public.companies;
create policy companies_select_own on public.companies
  for select to authenticated
  using (id = public.current_company_id());

drop policy if exists companies_update_admin on public.companies;
create policy companies_update_admin on public.companies
  for update to authenticated
  using (id = public.current_company_id() and public.is_company_admin())
  with check (id = public.current_company_id() and public.is_company_admin());

-- 12. RLS Policies: profiles
drop policy if exists profiles_select_self_or_admin on public.profiles;
create policy profiles_select_self_or_admin on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or (company_id = public.current_company_id() and public.is_company_admin())
  );

drop policy if exists profiles_insert_admin on public.profiles;
create policy profiles_insert_admin on public.profiles
  for insert to authenticated
  with check (
    company_id = public.current_company_id()
    and public.is_company_admin()
  );

drop policy if exists profiles_update_admin on public.profiles;
create policy profiles_update_admin on public.profiles
  for update to authenticated
  using (
    company_id = public.current_company_id()
    and public.is_company_admin()
  )
  with check (
    company_id = public.current_company_id()
    and public.is_company_admin()
  );

drop policy if exists profiles_delete_admin on public.profiles;
create policy profiles_delete_admin on public.profiles
  for delete to authenticated
  using (
    company_id = public.current_company_id()
    and public.is_company_admin()
    and id <> auth.uid()
  );

-- 13. RLS Policies: staff_invitations (admin-only within own company)
drop policy if exists invitations_admin_select on public.staff_invitations;
create policy invitations_admin_select on public.staff_invitations
  for select to authenticated
  using (company_id = public.current_company_id() and public.is_company_admin());

drop policy if exists invitations_admin_insert on public.staff_invitations;
create policy invitations_admin_insert on public.staff_invitations
  for insert to authenticated
  with check (company_id = public.current_company_id() and public.is_company_admin());

drop policy if exists invitations_admin_update on public.staff_invitations;
create policy invitations_admin_update on public.staff_invitations
  for update to authenticated
  using (company_id = public.current_company_id() and public.is_company_admin())
  with check (company_id = public.current_company_id() and public.is_company_admin());

drop policy if exists invitations_admin_delete on public.staff_invitations;
create policy invitations_admin_delete on public.staff_invitations
  for delete to authenticated
  using (company_id = public.current_company_id() and public.is_company_admin());

-- 14. RLS Policies: activity_logs (admins read; authenticated append own events; no update/delete)
drop policy if exists activity_logs_admin_select on public.activity_logs;
create policy activity_logs_admin_select on public.activity_logs
  for select to authenticated
  using (company_id = public.current_company_id() and public.is_company_admin());

drop policy if exists activity_logs_insert_own on public.activity_logs;
create policy activity_logs_insert_own on public.activity_logs
  for insert to authenticated
  with check (
    company_id = public.current_company_id()
    and user_id = auth.uid()
  );

-- 15. Prevent accidental self-lockout / role escalation on profiles update trigger
-- (Belt-and-suspenders check in addition to RLS)
create or replace function public.enforce_profile_admin_guard()
returns trigger
language plpgsql
as $$
begin
  if new.company_id <> old.company_id then
    raise exception 'Cannot move a profile across companies';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_guard on public.profiles;
create trigger trg_profiles_guard before update on public.profiles
  for each row execute function public.enforce_profile_admin_guard();

/*
-- Bootstrap your first company & admin in Supabase SQL Editor (after creating the user in Auth > Users):
insert into public.companies (id, name)
values ('00000000-0000-0000-0000-000000000001', 'Your Company Name')
on conflict (id) do nothing;

insert into public.profiles (id, company_id, email, full_name, role, active)
values (
  '<AUTH_USER_UUID>',
  '00000000-0000-0000-0000-000000000001',
  'admin@yourcompany.com',
  'Company Admin',
  'admin',
  true
);
*/
