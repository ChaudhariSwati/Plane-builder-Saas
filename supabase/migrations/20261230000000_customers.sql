-- Panel Builder SaaS: Customer Master + nullable customer_id on quotes & leads
-- RLS: company-scoped reads for authenticated company users; writes restricted to admin & sales.
-- Grants: authenticated and service_role only (never anon / public).

-- 1. Customers table
create table if not exists public.customers (
  id text primary key,
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  name text not null check (char_length(trim(name)) between 1 and 160),
  mobile text not null default '',
  gstin text not null default '',
  address text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_customers_company_name
  on public.customers (company_id, lower(name));

drop trigger if exists trg_customers_updated on public.customers;
create trigger trg_customers_updated before update on public.customers
  for each row execute function public.touch_updated_at();

-- 2. Nullable customer_id links on quotes & leads (existing text fields stay intact)
alter table public.quotes
  add column if not exists customer_id text references public.customers (id) on delete set null;

alter table public.leads
  add column if not exists customer_id text references public.customers (id) on delete set null;

create index if not exists idx_quotes_customer_id on public.quotes (customer_id);
create index if not exists idx_leads_customer_id on public.leads (customer_id);

-- 3. Enable RLS
alter table public.customers enable row level security;

-- 4. Revoke all from PUBLIC / anon; grant strictly to authenticated & service_role
revoke all on public.customers from public, anon;
grant select, insert, update, delete on public.customers to authenticated, service_role;

-- 5. RLS Policies: customers (company reads; admin/sales write)
drop policy if exists customers_select_company on public.customers;
create policy customers_select_company on public.customers
  for select to authenticated
  using (company_id = public.current_company_id());

drop policy if exists customers_insert_sales on public.customers;
create policy customers_insert_sales on public.customers
  for insert to authenticated
  with check (company_id = public.current_company_id() and public.can_write_sales());

drop policy if exists customers_update_sales on public.customers;
create policy customers_update_sales on public.customers
  for update to authenticated
  using (company_id = public.current_company_id() and public.can_write_sales())
  with check (company_id = public.current_company_id() and public.can_write_sales());

drop policy if exists customers_delete_sales on public.customers;
create policy customers_delete_sales on public.customers
  for delete to authenticated
  using (company_id = public.current_company_id() and public.can_write_sales());
