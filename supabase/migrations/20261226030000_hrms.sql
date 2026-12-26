-- Panel Builder SaaS: HRMS (Employees, Attendance, Leave Requests, Holidays)
-- Links staff records to public.profiles where email matches or profile_id is provided.
-- RLS: company-scoped; admin manages all; employees read & clock in/out only for themselves.
-- One attendance record per employee per day enforced via unique constraint.
-- Grants: authenticated and service_role only (never anon / public).

-- 1. Employees (staff directory + per-employee shifts & leave quotas)
create table if not exists public.employees (
  id text primary key,
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  profile_id uuid references public.profiles (id) on delete set null,
  name text not null check (char_length(trim(name)) > 0),
  mobile text not null default '',
  email text not null default '',
  role text not null default 'Sales',
  department text not null default 'Sales',
  attendance_status text not null default 'Available',
  active boolean not null default true,
  joined_date text not null,
  shift jsonb,
  leave_quota jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_employees_company_profile
  on public.employees (company_id, profile_id);

create index if not exists idx_employees_company_email
  on public.employees (company_id, lower(email));

-- Auto-link staff record to an auth profile in the same company when email matches
create or replace function public.link_employee_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.profile_id is null and char_length(trim(coalesce(new.email, ''))) > 3 then
    select id into new.profile_id
    from public.profiles
    where company_id = new.company_id
      and lower(email) = lower(trim(new.email))
    limit 1;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_employees_link_profile on public.employees;
create trigger trg_employees_link_profile
  before insert or update on public.employees
  for each row execute function public.link_employee_profile();

-- Helper: true when the given employee_id belongs to the current authenticated user
create or replace function public.is_own_employee(p_employee_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.employees
    where id = p_employee_id
      and company_id = public.current_company_id()
      and profile_id = auth.uid()
  );
$$;

-- 2. Attendance (one record per employee per day)
create table if not exists public.attendance (
  id text primary key,
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  employee_id text not null references public.employees (id) on delete cascade,
  date text not null,
  status text not null default 'Present',
  check_in text,
  check_out text,
  notes text,
  linked_lead_id text,
  linked_complaint_id text,
  edited_by text,
  edited_at timestamptz,
  edit_history jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, employee_id, date)
);

create index if not exists idx_attendance_company_date
  on public.attendance (company_id, date desc);

create index if not exists idx_attendance_employee_date
  on public.attendance (employee_id, date desc);

-- 3. Leave Requests
create table if not exists public.leave_requests (
  id text primary key,
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  employee_id text not null references public.employees (id) on delete cascade,
  type text not null check (type in ('CL', 'SL', 'EL', 'Unpaid')),
  from_date text not null,
  to_date text not null,
  days numeric(6,2) not null check (days > 0),
  reason text not null default '',
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected')),
  decided_by text,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_leave_requests_company_created
  on public.leave_requests (company_id, created_at desc);

create index if not exists idx_leave_requests_employee
  on public.leave_requests (employee_id, from_date desc);

-- 4. Holidays
create table if not exists public.holidays (
  id text primary key,
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  date text not null,
  name text not null check (char_length(trim(name)) > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, date)
);

-- Updated-at triggers
drop trigger if exists trg_employees_updated on public.employees;
create trigger trg_employees_updated before update on public.employees
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_attendance_updated on public.attendance;
create trigger trg_attendance_updated before update on public.attendance
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_leave_requests_updated on public.leave_requests;
create trigger trg_leave_requests_updated before update on public.leave_requests
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_holidays_updated on public.holidays;
create trigger trg_holidays_updated before update on public.holidays
  for each row execute function public.touch_updated_at();

-- 5. Enable RLS on all HRMS tables
alter table public.employees enable row level security;
alter table public.attendance enable row level security;
alter table public.leave_requests enable row level security;
alter table public.holidays enable row level security;

-- 6. Revoke all from PUBLIC / anon; grant strictly to authenticated & service_role
revoke all on public.employees from public, anon;
revoke all on public.attendance from public, anon;
revoke all on public.leave_requests from public, anon;
revoke all on public.holidays from public, anon;

grant select, insert, update, delete on public.employees to authenticated, service_role;
grant select, insert, update, delete on public.attendance to authenticated, service_role;
grant select, insert, update, delete on public.leave_requests to authenticated, service_role;
grant select, insert, update, delete on public.holidays to authenticated, service_role;

revoke all on function public.is_own_employee(text) from public, anon;
grant execute on function public.is_own_employee(text) to authenticated, service_role;

-- 7. RLS Policies: employees (admin manages all; employees read only themselves)
drop policy if exists employees_select_self_or_admin on public.employees;
create policy employees_select_self_or_admin on public.employees
  for select to authenticated
  using (
    company_id = public.current_company_id()
    and (public.is_company_admin() or profile_id = auth.uid())
  );

drop policy if exists employees_insert_admin on public.employees;
create policy employees_insert_admin on public.employees
  for insert to authenticated
  with check (company_id = public.current_company_id() and public.is_company_admin());

drop policy if exists employees_update_admin on public.employees;
create policy employees_update_admin on public.employees
  for update to authenticated
  using (company_id = public.current_company_id() and public.is_company_admin())
  with check (company_id = public.current_company_id() and public.is_company_admin());

drop policy if exists employees_delete_admin on public.employees;
create policy employees_delete_admin on public.employees
  for delete to authenticated
  using (company_id = public.current_company_id() and public.is_company_admin());

-- 8. RLS Policies: attendance (admin all; employee reads & clocks in/out only for self)
drop policy if exists attendance_select_self_or_admin on public.attendance;
create policy attendance_select_self_or_admin on public.attendance
  for select to authenticated
  using (
    company_id = public.current_company_id()
    and (public.is_company_admin() or public.is_own_employee(employee_id))
  );

drop policy if exists attendance_insert_self_or_admin on public.attendance;
create policy attendance_insert_self_or_admin on public.attendance
  for insert to authenticated
  with check (
    company_id = public.current_company_id()
    and (public.is_company_admin() or public.is_own_employee(employee_id))
  );

drop policy if exists attendance_update_self_or_admin on public.attendance;
create policy attendance_update_self_or_admin on public.attendance
  for update to authenticated
  using (
    company_id = public.current_company_id()
    and (public.is_company_admin() or public.is_own_employee(employee_id))
  )
  with check (
    company_id = public.current_company_id()
    and (public.is_company_admin() or public.is_own_employee(employee_id))
  );

drop policy if exists attendance_delete_admin on public.attendance;
create policy attendance_delete_admin on public.attendance
  for delete to authenticated
  using (company_id = public.current_company_id() and public.is_company_admin());

-- 9. RLS Policies: leave_requests (admin manages all; employee reads/applies/deletes own pending)
drop policy if exists leaves_select_self_or_admin on public.leave_requests;
create policy leaves_select_self_or_admin on public.leave_requests
  for select to authenticated
  using (
    company_id = public.current_company_id()
    and (public.is_company_admin() or public.is_own_employee(employee_id))
  );

drop policy if exists leaves_insert_self_or_admin on public.leave_requests;
create policy leaves_insert_self_or_admin on public.leave_requests
  for insert to authenticated
  with check (
    company_id = public.current_company_id()
    and (
      public.is_company_admin()
      or (public.is_own_employee(employee_id) and status = 'Pending')
    )
  );

drop policy if exists leaves_update_admin on public.leave_requests;
create policy leaves_update_admin on public.leave_requests
  for update to authenticated
  using (company_id = public.current_company_id() and public.is_company_admin())
  with check (company_id = public.current_company_id() and public.is_company_admin());

drop policy if exists leaves_delete_self_or_admin on public.leave_requests;
create policy leaves_delete_self_or_admin on public.leave_requests
  for delete to authenticated
  using (
    company_id = public.current_company_id()
    and (
      public.is_company_admin()
      or (public.is_own_employee(employee_id) and status = 'Pending')
    )
  );

-- 10. RLS Policies: holidays (all company users read; admin writes)
drop policy if exists holidays_select_company on public.holidays;
create policy holidays_select_company on public.holidays
  for select to authenticated
  using (company_id = public.current_company_id());

drop policy if exists holidays_insert_admin on public.holidays;
create policy holidays_insert_admin on public.holidays
  for insert to authenticated
  with check (company_id = public.current_company_id() and public.is_company_admin());

drop policy if exists holidays_update_admin on public.holidays;
create policy holidays_update_admin on public.holidays
  for update to authenticated
  using (company_id = public.current_company_id() and public.is_company_admin())
  with check (company_id = public.current_company_id() and public.is_company_admin());

drop policy if exists holidays_delete_admin on public.holidays;
create policy holidays_delete_admin on public.holidays
  for delete to authenticated
  using (company_id = public.current_company_id() and public.is_company_admin());
