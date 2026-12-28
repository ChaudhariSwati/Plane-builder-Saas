-- Panel Builder SaaS: Public customer quote share links with atomic rate limiting
-- Security:
--   * No table access is EVER granted to `anon` or `public`.
--   * Public reads and Accept/Reject responses go strictly through the
--     `public-quote` Edge Function using `service_role` keyed by a 256-bit token.
--   * Authenticated company users can read share links; admin/sales can create & revoke.

-- 1. Optional customer response metadata on quotes (for notifications & status display)
alter table public.quotes
  add column if not exists customer_response_status text
    check (customer_response_status is null or customer_response_status in ('accepted', 'rejected')),
  add column if not exists customer_response_note text,
  add column if not exists customer_responded_at timestamptz;

-- 2. Quote share links
create table if not exists public.quote_share_links (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  quote_id text not null references public.quotes (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  token text not null unique check (char_length(token) between 32 and 128 and token ~ '^[A-Za-z0-9_-]+$'),
  expires_at timestamptz,
  revoked_at timestamptz,
  response_status text not null default 'pending' check (response_status in ('pending', 'accepted', 'rejected')),
  response_note text not null default '',
  responded_at timestamptz,
  view_count integer not null default 0 check (view_count >= 0),
  last_viewed_at timestamptz,
  company_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_quote_share_links_quote
  on public.quote_share_links (quote_id, created_at desc);

create index if not exists idx_quote_share_links_company
  on public.quote_share_links (company_id);

drop trigger if exists trg_quote_share_links_updated on public.quote_share_links;
create trigger trg_quote_share_links_updated before update on public.quote_share_links
  for each row execute function public.touch_updated_at();

-- 3. Persistent rate-limit buckets for public share endpoints (service_role only)
create table if not exists public.quote_share_rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  hit_count integer not null default 1 check (hit_count >= 1),
  primary key (bucket, window_start)
);

-- Atomic sliding-window counter: returns true if allowed, false if rate-limited
create or replace function public.check_share_rate_limit(
  p_bucket text,
  p_max integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_epoch bigint := floor(extract(epoch from v_now))::bigint;
  v_win bigint := greatest(1, p_window_seconds);
  v_window_start timestamptz := to_timestamp((v_epoch / v_win) * v_win);
  v_count integer;
begin
  insert into public.quote_share_rate_limits (bucket, window_start, hit_count)
  values (p_bucket, v_window_start, 1)
  on conflict (bucket, window_start) do update
    set hit_count = public.quote_share_rate_limits.hit_count + 1
  returning hit_count into v_count;

  -- Opportunistic cleanup of stale buckets older than 2 hours
  if v_count = 1 then
    delete from public.quote_share_rate_limits
    where window_start < v_now - interval '2 hours';
  end if;

  return v_count <= greatest(1, p_max);
end;
$$;

-- 4. Enable RLS on both tables
alter table public.quote_share_links enable row level security;
alter table public.quote_share_rate_limits enable row level security;

-- 5. Strict grants: NEVER grant anon or public access
revoke all on public.quote_share_links from public, anon;
revoke all on public.quote_share_rate_limits from public, anon, authenticated;
revoke all on function public.check_share_rate_limit(text, integer, integer) from public, anon, authenticated;

grant select, insert, update, delete on public.quote_share_links to authenticated, service_role;
grant select, insert, update, delete on public.quote_share_rate_limits to service_role;
grant execute on function public.check_share_rate_limit(text, integer, integer) to service_role;

-- 6. RLS Policies: quote_share_links (company reads; admin/sales write)
drop policy if exists share_links_select_company on public.quote_share_links;
create policy share_links_select_company on public.quote_share_links
  for select to authenticated
  using (company_id = public.current_company_id());

drop policy if exists share_links_insert_sales on public.quote_share_links;
create policy share_links_insert_sales on public.quote_share_links
  for insert to authenticated
  with check (company_id = public.current_company_id() and public.can_write_sales());

drop policy if exists share_links_update_sales on public.quote_share_links;
create policy share_links_update_sales on public.quote_share_links
  for update to authenticated
  using (company_id = public.current_company_id() and public.can_write_sales())
  with check (company_id = public.current_company_id() and public.can_write_sales());

drop policy if exists share_links_delete_sales on public.quote_share_links;
create policy share_links_delete_sales on public.quote_share_links
  for delete to authenticated
  using (company_id = public.current_company_id() and public.can_write_sales());
