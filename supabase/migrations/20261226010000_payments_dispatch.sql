-- Panel Builder SaaS: Payments, Dispatches, Dispatch Items, and per-company challan numbering
-- RLS: company-scoped reads for all active company users;
--      payments writes restricted to admin & sales;
--      dispatches & dispatch_items writes restricted to admin & store.
-- Grants: authenticated and service_role only (never anon / public).

-- 1. Helper: true when caller is an active admin or store user
create or replace function public.can_write_store()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and active = true
      and role in ('admin', 'store')
  );
$$;

-- 2. Payments
create table if not exists public.payments (
  id text primary key,
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  quote_id text not null default '',
  customer_name text not null default '',
  amount numeric(14,2) not null check (amount > 0),
  date text not null,
  mode text not null default 'UPI',
  reference text not null default '',
  milestone text not null default 'Advance',
  notes text not null default '',
  received_by_employee_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_payments_company_created
  on public.payments (company_id, created_at desc);

create index if not exists idx_payments_company_quote
  on public.payments (company_id, quote_id);

-- 3. Dispatches
create table if not exists public.dispatches (
  id text primary key,
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  challan_no text not null default '',
  quote_id text not null default '',
  customer_name text not null default '',
  delivery_address text not null default '',
  driver_id text,
  driver_name text not null default '',
  driver_mobile text not null default '',
  vehicle_no text not null default '',
  eway_bill_no text not null default '',
  eway_bill_date text not null default '',
  dispatch_date text not null,
  status text not null default 'Ready',
  stock_deducted boolean not null default false,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_dispatches_company_created
  on public.dispatches (company_id, created_at desc);

create index if not exists idx_dispatches_company_quote
  on public.dispatches (company_id, quote_id);

create unique index if not exists idx_dispatches_company_challan_unique
  on public.dispatches (company_id, challan_no)
  where challan_no <> '';

-- 4. Dispatch Items
create table if not exists public.dispatch_items (
  id text primary key,
  dispatch_id text not null references public.dispatches (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  position integer not null default 0,
  inventory_item_id text,
  cat text not null default '',
  description text not null default '',
  qty numeric(14,3) not null check (qty > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_dispatch_items_dispatch_pos
  on public.dispatch_items (dispatch_id, position asc);

create index if not exists idx_dispatch_items_company
  on public.dispatch_items (company_id);

-- Updated-at triggers
drop trigger if exists trg_payments_updated on public.payments;
create trigger trg_payments_updated before update on public.payments
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_dispatches_updated on public.dispatches;
create trigger trg_dispatches_updated before update on public.dispatches
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_dispatch_items_updated on public.dispatch_items;
create trigger trg_dispatch_items_updated before update on public.dispatch_items
  for each row execute function public.touch_updated_at();

-- Atomic next dispatch challan number generator (unique per company)
create or replace function public.next_dispatch_number(p_prefix text default 'DC-')
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company_id uuid;
  v_prefix text := coalesce(nullif(p_prefix, ''), 'DC-');
  v_key text := 'dispatch:' || v_prefix;
  v_max_existing integer := 0;
  v_next integer;
begin
  v_company_id := public.current_company_id();
  if v_company_id is null or not public.can_write_store() then
    raise exception 'Not authorized to generate challan numbers';
  end if;

  select coalesce(max((regexp_match(challan_no, '^' || regexp_replace(v_prefix, '([.^$*+?()\[\]{}|\\])', '\\\1', 'g') || '([0-9]+)'))[1]::integer), 0)
    into v_max_existing
  from public.dispatches
  where company_id = v_company_id
    and left(challan_no, length(v_prefix)) = v_prefix;

  insert into public.company_counters (company_id, counter_key, next_value, created_by)
  values (v_company_id, v_key, greatest(1, v_max_existing + 1), auth.uid())
  on conflict (company_id, counter_key) do update
    set next_value = greatest(public.company_counters.next_value, v_max_existing + 1)
  returning next_value into v_next;

  update public.company_counters
  set next_value = v_next + 1, updated_at = now()
  where company_id = v_company_id and counter_key = v_key;

  return v_prefix || lpad(v_next::text, 4, '0');
end;
$$;

-- 5. Enable RLS on all new tables
alter table public.payments enable row level security;
alter table public.dispatches enable row level security;
alter table public.dispatch_items enable row level security;

-- 6. Revoke all from PUBLIC / anon; grant strictly to authenticated & service_role
revoke all on public.payments from public, anon;
revoke all on public.dispatches from public, anon;
revoke all on public.dispatch_items from public, anon;

grant select, insert, update, delete on public.payments to authenticated, service_role;
grant select, insert, update, delete on public.dispatches to authenticated, service_role;
grant select, insert, update, delete on public.dispatch_items to authenticated, service_role;

revoke all on function public.can_write_store() from public, anon;
revoke all on function public.next_dispatch_number(text) from public, anon;

grant execute on function public.can_write_store() to authenticated, service_role;
grant execute on function public.next_dispatch_number(text) to authenticated, service_role;

-- 7. RLS Policies: payments (company reads; admin/sales write)
drop policy if exists payments_select_company on public.payments;
create policy payments_select_company on public.payments
  for select to authenticated
  using (company_id = public.current_company_id());

drop policy if exists payments_insert_sales on public.payments;
create policy payments_insert_sales on public.payments
  for insert to authenticated
  with check (company_id = public.current_company_id() and public.can_write_sales());

drop policy if exists payments_update_sales on public.payments;
create policy payments_update_sales on public.payments
  for update to authenticated
  using (company_id = public.current_company_id() and public.can_write_sales())
  with check (company_id = public.current_company_id() and public.can_write_sales());

drop policy if exists payments_delete_sales on public.payments;
create policy payments_delete_sales on public.payments
  for delete to authenticated
  using (company_id = public.current_company_id() and public.can_write_sales());

-- 8. RLS Policies: dispatches (company reads; admin/store write)
drop policy if exists dispatches_select_company on public.dispatches;
create policy dispatches_select_company on public.dispatches
  for select to authenticated
  using (company_id = public.current_company_id());

drop policy if exists dispatches_insert_store on public.dispatches;
create policy dispatches_insert_store on public.dispatches
  for insert to authenticated
  with check (company_id = public.current_company_id() and public.can_write_store());

drop policy if exists dispatches_update_store on public.dispatches;
create policy dispatches_update_store on public.dispatches
  for update to authenticated
  using (company_id = public.current_company_id() and public.can_write_store())
  with check (company_id = public.current_company_id() and public.can_write_store());

drop policy if exists dispatches_delete_store on public.dispatches;
create policy dispatches_delete_store on public.dispatches
  for delete to authenticated
  using (company_id = public.current_company_id() and public.can_write_store());

-- 9. RLS Policies: dispatch_items (company reads; admin/store write)
drop policy if exists dispatch_items_select_company on public.dispatch_items;
create policy dispatch_items_select_company on public.dispatch_items
  for select to authenticated
  using (company_id = public.current_company_id());

drop policy if exists dispatch_items_insert_store on public.dispatch_items;
create policy dispatch_items_insert_store on public.dispatch_items
  for insert to authenticated
  with check (company_id = public.current_company_id() and public.can_write_store());

drop policy if exists dispatch_items_update_store on public.dispatch_items;
create policy dispatch_items_update_store on public.dispatch_items
  for update to authenticated
  using (company_id = public.current_company_id() and public.can_write_store())
  with check (company_id = public.current_company_id() and public.can_write_store());

drop policy if exists dispatch_items_delete_store on public.dispatch_items;
create policy dispatch_items_delete_store on public.dispatch_items
  for delete to authenticated
  using (company_id = public.current_company_id() and public.can_write_store());

-- 10. Allow store role to update company_counters for dispatch numbering too
drop policy if exists counters_write_sales on public.company_counters;
create policy counters_write_ops on public.company_counters
  for all to authenticated
  using (company_id = public.current_company_id() and (public.can_write_sales() or public.can_write_store()))
  with check (company_id = public.current_company_id() and (public.can_write_sales() or public.can_write_store()));
