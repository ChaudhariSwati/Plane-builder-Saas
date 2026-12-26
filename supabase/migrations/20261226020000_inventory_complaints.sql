-- Panel Builder SaaS: Inventory, Stock Movements, Complaints, and atomic stock deduction
-- RLS: company-scoped reads for all active company users;
--      inventory_items & inventory_movements writes: admin & store only (plus atomic RPC for Complaint Spare);
--      complaints: admin/sales/store write all; technicians can update their own assigned complaints.
-- Grants: authenticated and service_role only (never anon / public).

-- 1. Inventory Items
create table if not exists public.inventory_items (
  id text primary key,
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  cat text not null check (char_length(trim(cat)) > 0),
  name text not null default '',
  brand text not null default 'General',
  unit text not null default 'Nos',
  stock_qty numeric(14,3) not null default 0 check (stock_qty >= 0),
  reserved_qty numeric(14,3) not null default 0 check (reserved_qty >= 0),
  reorder_level numeric(14,3) not null default 0 check (reorder_level >= 0),
  unit_price numeric(14,2) not null default 0 check (unit_price >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_inventory_company_cat
  on public.inventory_items (company_id, cat);

create unique index if not exists idx_inventory_company_cat_unique
  on public.inventory_items (company_id, upper(cat));

-- 2. Inventory Movements
create table if not exists public.inventory_movements (
  id text primary key,
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  item_id text not null references public.inventory_items (id) on delete cascade,
  cat text not null default '',
  type text not null check (type in ('Inward', 'Dispatch', 'Complaint Spare', 'Adjustment')),
  delta numeric(14,3) not null,
  reference_id text not null default '',
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_movements_company_created
  on public.inventory_movements (company_id, created_at desc);

create index if not exists idx_movements_item_id
  on public.inventory_movements (item_id);

-- 3. Complaints
create table if not exists public.complaints (
  id text primary key,
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  ticket_no text not null default '',
  customer_name text not null default '',
  mobile text not null default '',
  site_address text not null default '',
  quote_id text,
  dispatch_id text,
  category text not null default '',
  priority text not null default 'Medium',
  description text not null default '',
  assigned_employee_id text,
  assigned_user_id uuid references auth.users (id) on delete set null,
  status text not null default 'Open',
  spares_used jsonb not null default '[]'::jsonb,
  spares_deducted boolean not null default false,
  resolution_notes text not null default '',
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_complaints_company_created
  on public.complaints (company_id, created_at desc);

create index if not exists idx_complaints_assigned_user
  on public.complaints (company_id, assigned_user_id);

create unique index if not exists idx_complaints_company_ticket_unique
  on public.complaints (company_id, ticket_no)
  where ticket_no <> '';

-- Updated-at triggers
drop trigger if exists trg_inventory_items_updated on public.inventory_items;
create trigger trg_inventory_items_updated before update on public.inventory_items
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_inventory_movements_updated on public.inventory_movements;
create trigger trg_inventory_movements_updated before update on public.inventory_movements
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_complaints_updated on public.complaints;
create trigger trg_complaints_updated before update on public.complaints
  for each row execute function public.touch_updated_at();

-- 4. Atomic stock adjustment function (row-locked; stock can never go negative)
create or replace function public.adjust_inventory_stock(
  p_item_id text,
  p_delta numeric,
  p_type text,
  p_reference_id text default '',
  p_note text default '',
  p_movement_id text default null
)
returns public.inventory_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company_id uuid;
  v_role public.app_role;
  v_item public.inventory_items%rowtype;
  v_new_qty numeric(14,3);
  v_mov_id text;
begin
  v_company_id := public.current_company_id();
  v_role := public.current_user_role();

  if v_company_id is null or v_role is null then
    raise exception 'Not authenticated';
  end if;

  if p_type not in ('Inward', 'Dispatch', 'Complaint Spare', 'Adjustment') then
    raise exception 'Invalid movement type: %', p_type;
  end if;

  -- Role check: admin & store for all movements; technician allowed for Complaint Spare deductions only
  if v_role not in ('admin', 'store') then
    if not (v_role = 'technician' and p_type = 'Complaint Spare' and p_delta < 0) then
      raise exception 'Permission denied: role % cannot perform % stock adjustment', v_role, p_type;
    end if;
  end if;

  if p_delta = 0 then
    select * into v_item
    from public.inventory_items
    where id = p_item_id and company_id = v_company_id;
    if not found then
      raise exception 'Inventory item not found';
    end if;
    return v_item;
  end if;

  -- Lock row for atomic update
  select * into v_item
  from public.inventory_items
  where id = p_item_id and company_id = v_company_id
  for update;

  if not found then
    raise exception 'Inventory item not found';
  end if;

  v_new_qty := v_item.stock_qty + p_delta;
  if v_new_qty < 0 then
    raise exception 'Insufficient stock for %: available %, requested change %',
      v_item.cat, v_item.stock_qty, p_delta;
  end if;

  update public.inventory_items
  set stock_qty = v_new_qty, updated_at = now()
  where id = v_item.id and company_id = v_company_id
  returning * into v_item;

  v_mov_id := coalesce(nullif(p_movement_id, ''), gen_random_uuid()::text);

  insert into public.inventory_movements (
    id, company_id, created_by, item_id, cat, type, delta, reference_id, note
  ) values (
    v_mov_id, v_company_id, auth.uid(), v_item.id, v_item.cat, p_type, p_delta, coalesce(p_reference_id, ''), coalesce(p_note, '')
  );

  return v_item;
end;
$$;

-- 5. Atomic complaint ticket number generator (unique per company)
create or replace function public.next_complaint_number(p_prefix text default 'CMP-')
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company_id uuid;
  v_prefix text := coalesce(nullif(p_prefix, ''), 'CMP-');
  v_key text := 'complaint:' || v_prefix;
  v_max_existing integer := 0;
  v_next integer;
begin
  v_company_id := public.current_company_id();
  if v_company_id is null then
    raise exception 'Not authorized to generate ticket numbers';
  end if;

  select coalesce(max((regexp_match(ticket_no, '^' || regexp_replace(v_prefix, '([.^$*+?()\[\]{}|\\])', '\\\1', 'g') || '([0-9]+)'))[1]::integer), 0)
    into v_max_existing
  from public.complaints
  where company_id = v_company_id
    and left(ticket_no, length(v_prefix)) = v_prefix;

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

-- 6. Enable RLS on all new tables
alter table public.inventory_items enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.complaints enable row level security;

-- 7. Revoke all from PUBLIC / anon; grant strictly to authenticated & service_role
revoke all on public.inventory_items from public, anon;
revoke all on public.inventory_movements from public, anon;
revoke all on public.complaints from public, anon;

grant select, insert, update, delete on public.inventory_items to authenticated, service_role;
grant select, insert, update, delete on public.inventory_movements to authenticated, service_role;
grant select, insert, update, delete on public.complaints to authenticated, service_role;

revoke all on function public.adjust_inventory_stock(text, numeric, text, text, text, text) from public, anon;
revoke all on function public.next_complaint_number(text) from public, anon;

grant execute on function public.adjust_inventory_stock(text, numeric, text, text, text, text) to authenticated, service_role;
grant execute on function public.next_complaint_number(text) to authenticated, service_role;

-- 8. RLS Policies: inventory_items (company reads; admin/store write)
drop policy if exists inventory_select_company on public.inventory_items;
create policy inventory_select_company on public.inventory_items
  for select to authenticated
  using (company_id = public.current_company_id());

drop policy if exists inventory_insert_store on public.inventory_items;
create policy inventory_insert_store on public.inventory_items
  for insert to authenticated
  with check (company_id = public.current_company_id() and public.can_write_store());

drop policy if exists inventory_update_store on public.inventory_items;
create policy inventory_update_store on public.inventory_items
  for update to authenticated
  using (company_id = public.current_company_id() and public.can_write_store())
  with check (company_id = public.current_company_id() and public.can_write_store());

drop policy if exists inventory_delete_store on public.inventory_items;
create policy inventory_delete_store on public.inventory_items
  for delete to authenticated
  using (company_id = public.current_company_id() and public.can_write_store());

-- 9. RLS Policies: inventory_movements (company reads; admin/store write directly; RPC handles atomic spares)
drop policy if exists movements_select_company on public.inventory_movements;
create policy movements_select_company on public.inventory_movements
  for select to authenticated
  using (company_id = public.current_company_id());

drop policy if exists movements_insert_store on public.inventory_movements;
create policy movements_insert_store on public.inventory_movements
  for insert to authenticated
  with check (company_id = public.current_company_id() and public.can_write_store());

drop policy if exists movements_delete_admin on public.inventory_movements;
create policy movements_delete_admin on public.inventory_movements
  for delete to authenticated
  using (company_id = public.current_company_id() and public.is_company_admin());

-- 10. RLS Policies: complaints (company reads; admin/sales/store write; technician updates own assigned)
drop policy if exists complaints_select_company on public.complaints;
create policy complaints_select_company on public.complaints
  for select to authenticated
  using (company_id = public.current_company_id());

drop policy if exists complaints_insert_company on public.complaints;
create policy complaints_insert_company on public.complaints
  for insert to authenticated
  with check (
    company_id = public.current_company_id()
    and (public.can_write_store() or public.can_write_sales())
  );

drop policy if exists complaints_update_role_or_assigned on public.complaints;
create policy complaints_update_role_or_assigned on public.complaints
  for update to authenticated
  using (
    company_id = public.current_company_id()
    and (
      public.can_write_store()
      or public.can_write_sales()
      or assigned_user_id = auth.uid()
      or created_by = auth.uid()
    )
  )
  with check (
    company_id = public.current_company_id()
    and (
      public.can_write_store()
      or public.can_write_sales()
      or assigned_user_id = auth.uid()
      or created_by = auth.uid()
    )
  );

drop policy if exists complaints_delete_admin on public.complaints;
create policy complaints_delete_admin on public.complaints
  for delete to authenticated
  using (company_id = public.current_company_id() and public.is_company_admin());
