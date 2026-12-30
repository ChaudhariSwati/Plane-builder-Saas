-- Panel Builder SaaS: Sales Orders (immutable snapshot created from Approved quote)
-- Guarantees:
--   * Unique quote_id: a quote can be converted to an order at most once.
--   * Items & totals stored as snapshot so later quote edits do not alter the order.
--   * RLS: company-scoped reads; admin & sales can create/update/delete.
--   * Grants: authenticated and service_role only (never anon / public).

create table if not exists public.sales_orders (
  id text primary key,
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  quote_id text not null unique,
  quote_number text not null default '',
  customer_id text,
  order_number text not null default '',
  order_date text not null,
  party_name text not null default '',
  party_mobile text not null default '',
  party_address text not null default '',
  party_gstin text not null default '',
  items jsonb not null default '[]'::jsonb,
  gst_rate numeric(6,2) not null default 18,
  tax_type text,
  mrp_total numeric(14,2) not null default 0,
  discount_total numeric(14,2) not null default 0,
  net_total numeric(14,2) not null default 0,
  tax_total numeric(14,2) not null default 0,
  grand_total numeric(14,2) not null default 0,
  terms text,
  notes text not null default '',
  status text not null default 'Open' check (status in ('Open', 'In Progress', 'Completed', 'Cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sales_orders_company_created
  on public.sales_orders (company_id, created_at desc);

create unique index if not exists idx_sales_orders_company_number_unique
  on public.sales_orders (company_id, order_number)
  where order_number <> '';

drop trigger if exists trg_sales_orders_updated on public.sales_orders;
create trigger trg_sales_orders_updated before update on public.sales_orders
  for each row execute function public.touch_updated_at();

-- Atomic next sales order number generator (SO-0001...)
create or replace function public.next_order_number(p_prefix text default 'SO-')
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company_id uuid;
  v_prefix text := coalesce(nullif(p_prefix, ''), 'SO-');
  v_key text := 'order:' || v_prefix;
  v_max_existing integer := 0;
  v_next integer;
begin
  v_company_id := public.current_company_id();
  if v_company_id is null or not public.can_write_sales() then
    raise exception 'Not authorized to generate order numbers';
  end if;

  select coalesce(max((regexp_match(order_number, '^' || regexp_replace(v_prefix, '([.^$*+?()\[\]{}|\\])', '\\\1', 'g') || '([0-9]+)'))[1]::integer), 0)
    into v_max_existing
  from public.sales_orders
  where company_id = v_company_id
    and left(order_number, length(v_prefix)) = v_prefix;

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

-- Enable RLS
alter table public.sales_orders enable row level security;

-- Revoke all from PUBLIC / anon; grant strictly to authenticated & service_role
revoke all on public.sales_orders from public, anon;
revoke all on function public.next_order_number(text) from public, anon;

grant select, insert, update, delete on public.sales_orders to authenticated, service_role;
grant execute on function public.next_order_number(text) to authenticated, service_role;

-- RLS Policies: sales_orders (company reads; admin/sales write)
drop policy if exists sales_orders_select_company on public.sales_orders;
create policy sales_orders_select_company on public.sales_orders
  for select to authenticated
  using (company_id = public.current_company_id());

drop policy if exists sales_orders_insert_sales on public.sales_orders;
create policy sales_orders_insert_sales on public.sales_orders
  for insert to authenticated
  with check (company_id = public.current_company_id() and public.can_write_sales());

drop policy if exists sales_orders_update_sales on public.sales_orders;
create policy sales_orders_update_sales on public.sales_orders
  for update to authenticated
  using (company_id = public.current_company_id() and public.can_write_sales())
  with check (company_id = public.current_company_id() and public.can_write_sales());

drop policy if exists sales_orders_delete_sales on public.sales_orders;
create policy sales_orders_delete_sales on public.sales_orders
  for delete to authenticated
  using (company_id = public.current_company_id() and public.can_write_sales());
