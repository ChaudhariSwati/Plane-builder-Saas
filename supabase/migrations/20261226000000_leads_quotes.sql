-- Panel Builder SaaS: Leads, Quotes, Quote Items, and per-company quote numbering
-- RLS: company-scoped reads for all active company users; writes restricted to admin & sales.
-- Grants: authenticated and service_role only (never anon / public).

-- 1. Helper: true when caller is an active admin or sales user
create or replace function public.can_write_sales()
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
      and role in ('admin', 'sales')
  );
$$;

-- 2. Leads
create table if not exists public.leads (
  id text primary key,
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  customer_name text not null default '',
  country text not null default 'IN',
  mobile_country text not null default 'IN',
  mobile text not null default '',
  alternate_country text not null default 'IN',
  alternate_mobile text not null default '',
  email text not null default '',
  address text not null default '',
  city text not null default '',
  district text not null default '',
  state text not null default '',
  pincode text not null default '',
  source text not null default '',
  requirement_notes text not null default '',
  assigned_employee_id text,
  next_follow_up_date text not null default '',
  follow_up_logs jsonb not null default '[]'::jsonb,
  site_visits jsonb not null default '[]'::jsonb,
  status text not null default 'New',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_leads_company_created
  on public.leads (company_id, created_at desc);

-- 3. Quotes
create table if not exists public.quotes (
  id text primary key,
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  number text not null default '',
  date text not null,
  valid_until text,
  payment_due_date text,
  party_name text not null default '',
  party_mobile text not null default '',
  party_address text not null default '',
  party_gstin text not null default '',
  gst_rate numeric(6,2) not null default 18,
  tax_type text,
  mrp_total numeric(14,2) not null default 0,
  discount_total numeric(14,2) not null default 0,
  net_total numeric(14,2) not null default 0,
  tax_total numeric(14,2) not null default 0,
  grand_total numeric(14,2) not null default 0,
  terms text,
  notes text not null default '',
  lead_id text,
  status text not null default 'Draft',
  reserved_by_cat jsonb,
  revision_group_id text,
  revision_no integer,
  parent_quote_id text,
  superseded_by_quote_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_quotes_company_created
  on public.quotes (company_id, created_at desc);

create unique index if not exists idx_quotes_company_number_unique
  on public.quotes (company_id, number)
  where number <> '';

-- 4. Quote Items
create table if not exists public.quote_items (
  id text primary key,
  quote_id text not null references public.quotes (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  position integer not null default 0,
  kind text not null default 'item' check (kind in ('item', 'section')),
  cat text not null default '',
  description text not null default '',
  brand text not null default '',
  list_id text not null default '',
  mrp numeric(14,2) not null default 0,
  qty numeric(14,3) not null default 0,
  disc numeric(6,2) not null default 0,
  unit text,
  hsn text,
  custom boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_quote_items_quote_pos
  on public.quote_items (quote_id, position asc);

create index if not exists idx_quote_items_company
  on public.quote_items (company_id);

-- 5. Per-company atomic sequence counters for quote numbers (Q-0001...)
create table if not exists public.company_counters (
  company_id uuid not null references public.companies (id) on delete cascade,
  counter_key text not null,
  next_value integer not null default 1 check (next_value >= 1),
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (company_id, counter_key)
);

-- Updated-at triggers
drop trigger if exists trg_leads_updated on public.leads;
create trigger trg_leads_updated before update on public.leads
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_quotes_updated on public.quotes;
create trigger trg_quotes_updated before update on public.quotes
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_quote_items_updated on public.quote_items;
create trigger trg_quote_items_updated before update on public.quote_items
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_company_counters_updated on public.company_counters;
create trigger trg_company_counters_updated before update on public.company_counters
  for each row execute function public.touch_updated_at();

-- Atomic next quote number generator (unique per company)
create or replace function public.next_quote_number(p_prefix text default 'Q-')
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company_id uuid;
  v_prefix text := coalesce(nullif(p_prefix, ''), 'Q-');
  v_key text := 'quote:' || v_prefix;
  v_max_existing integer := 0;
  v_next integer;
  v_candidate text;
begin
  v_company_id := public.current_company_id();
  if v_company_id is null or not public.can_write_sales() then
    raise exception 'Not authorized to generate quote numbers';
  end if;

  select coalesce(max((regexp_match(number, '^' || regexp_replace(v_prefix, '([.^$*+?()\[\]{}|\\])', '\\\1', 'g') || '([0-9]+)'))[1]::integer), 0)
    into v_max_existing
  from public.quotes
  where company_id = v_company_id
    and left(number, length(v_prefix)) = v_prefix;

  insert into public.company_counters (company_id, counter_key, next_value, created_by)
  values (v_company_id, v_key, greatest(1, v_max_existing + 1), auth.uid())
  on conflict (company_id, counter_key) do update
    set next_value = greatest(public.company_counters.next_value, v_max_existing + 1)
  returning next_value into v_next;

  update public.company_counters
  set next_value = v_next + 1, updated_at = now()
  where company_id = v_company_id and counter_key = v_key;

  v_candidate := v_prefix || lpad(v_next::text, 4, '0');
  return v_candidate;
end;
$$;

-- 6. Enable RLS on all new tables
alter table public.leads enable row level security;
alter table public.quotes enable row level security;
alter table public.quote_items enable row level security;
alter table public.company_counters enable row level security;

-- 7. Revoke all from PUBLIC / anon; grant strictly to authenticated & service_role
revoke all on public.leads from public, anon;
revoke all on public.quotes from public, anon;
revoke all on public.quote_items from public, anon;
revoke all on public.company_counters from public, anon;

grant select, insert, update, delete on public.leads to authenticated, service_role;
grant select, insert, update, delete on public.quotes to authenticated, service_role;
grant select, insert, update, delete on public.quote_items to authenticated, service_role;
grant select, insert, update, delete on public.company_counters to authenticated, service_role;

revoke all on function public.can_write_sales() from public, anon;
revoke all on function public.next_quote_number(text) from public, anon;

grant execute on function public.can_write_sales() to authenticated, service_role;
grant execute on function public.next_quote_number(text) to authenticated, service_role;

-- 8. RLS Policies: leads (company reads; admin/sales write)
drop policy if exists leads_select_company on public.leads;
create policy leads_select_company on public.leads
  for select to authenticated
  using (company_id = public.current_company_id());

drop policy if exists leads_insert_sales on public.leads;
create policy leads_insert_sales on public.leads
  for insert to authenticated
  with check (company_id = public.current_company_id() and public.can_write_sales());

drop policy if exists leads_update_sales on public.leads;
create policy leads_update_sales on public.leads
  for update to authenticated
  using (company_id = public.current_company_id() and public.can_write_sales())
  with check (company_id = public.current_company_id() and public.can_write_sales());

drop policy if exists leads_delete_sales on public.leads;
create policy leads_delete_sales on public.leads
  for delete to authenticated
  using (company_id = public.current_company_id() and public.can_write_sales());

-- 9. RLS Policies: quotes (company reads; admin/sales write)
drop policy if exists quotes_select_company on public.quotes;
create policy quotes_select_company on public.quotes
  for select to authenticated
  using (company_id = public.current_company_id());

drop policy if exists quotes_insert_sales on public.quotes;
create policy quotes_insert_sales on public.quotes
  for insert to authenticated
  with check (company_id = public.current_company_id() and public.can_write_sales());

drop policy if exists quotes_update_sales on public.quotes;
create policy quotes_update_sales on public.quotes
  for update to authenticated
  using (company_id = public.current_company_id() and public.can_write_sales())
  with check (company_id = public.current_company_id() and public.can_write_sales());

drop policy if exists quotes_delete_sales on public.quotes;
create policy quotes_delete_sales on public.quotes
  for delete to authenticated
  using (company_id = public.current_company_id() and public.can_write_sales());

-- 10. RLS Policies: quote_items (company reads; admin/sales write)
drop policy if exists quote_items_select_company on public.quote_items;
create policy quote_items_select_company on public.quote_items
  for select to authenticated
  using (company_id = public.current_company_id());

drop policy if exists quote_items_insert_sales on public.quote_items;
create policy quote_items_insert_sales on public.quote_items
  for insert to authenticated
  with check (company_id = public.current_company_id() and public.can_write_sales());

drop policy if exists quote_items_update_sales on public.quote_items;
create policy quote_items_update_sales on public.quote_items
  for update to authenticated
  using (company_id = public.current_company_id() and public.can_write_sales())
  with check (company_id = public.current_company_id() and public.can_write_sales());

drop policy if exists quote_items_delete_sales on public.quote_items;
create policy quote_items_delete_sales on public.quote_items
  for delete to authenticated
  using (company_id = public.current_company_id() and public.can_write_sales());

-- 11. RLS Policies: company_counters
drop policy if exists counters_select_company on public.company_counters;
create policy counters_select_company on public.company_counters
  for select to authenticated
  using (company_id = public.current_company_id());

drop policy if exists counters_write_sales on public.company_counters;
create policy counters_write_sales on public.company_counters
  for all to authenticated
  using (company_id = public.current_company_id() and public.can_write_sales())
  with check (company_id = public.current_company_id() and public.can_write_sales());
