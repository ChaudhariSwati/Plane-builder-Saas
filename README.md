# Panel Builder SaaS (QuoteDesk)

Multi-tenant electrical quotation, CRM, payments, dispatch, inventory, service complaints, HRMS, and analytics app built with **React + TypeScript + Vite + Supabase**.

## Local Setup

Requires **Node.js 18+**.

```bash
npm install
cp .env.example .env.local   # fill in your real Supabase URL & publishable key
npm run dev                  # http://localhost:5173
```

Verify price lists, unit tests, typecheck, and production build:

```bash
npm run check
```

## Environment Variables

Frontend (`.env.local` locally, Vercel Environment Variables in production — see [`.env.example`](.env.example)):

| Variable | Purpose |
|---|---|
| `VITE_SUPABASE_URL` | Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable / anon key (never use `service_role` in frontend) |

Edge Function (`invite-staff`, set via Supabase Secrets):

| Variable | Purpose |
|---|---|
| `ALLOWED_ORIGINS` | Comma-separated allowed origins for CORS and `redirectTo` (e.g. `https://plane-builder-saas.vercel.app,http://localhost:5173`) |

## Roles & Permissions

Enforced both in the UI (`src/lib/auth.ts`, `ProtectedWorkspace`) and in PostgreSQL Row Level Security (RLS).

| Role | Accessible Pages | Write Permissions (RLS) |
|---|---|---|
| **admin** | All pages including HRMS, Reports, Price Lists, Team Access, Activity Log, Settings | Full company-scoped CRUD, invite/manage staff, read `activity_logs`, approve leaves, manage holidays |
| **sales** | Dashboard, Leads, New Quote, Quotations, Payments | Create/update/delete leads, quotes, quote items, payments; read company inventory/dispatches/complaints |
| **store** | Dashboard, Inventory, Dispatch | Create/update/delete inventory, movements, dispatches, dispatch items; atomic stock adjustments |
| **technician** | Dashboard, Complaints | Update own assigned complaints & deduct `Complaint Spare` via atomic RPC; read/clock in-out own HRMS records |

Public signup is disabled. Staff join only through admin invitations (`Team Access` -> `Send Invite`).

## Database Migrations

Run the SQL files in `supabase/migrations/` **in order** using Supabase SQL Editor or the Supabase CLI (`supabase db push`):

1. `20261225000000_auth_companies_profiles.sql` — `companies`, `profiles`, `staff_invitations`, `activity_logs`, RLS, invite trigger
2. `20261226000000_leads_quotes.sql` — `leads`, `quotes`, `quote_items`, `company_counters`, `next_quote_number()` RPC
3. `20261226010000_payments_dispatch.sql` — `payments`, `dispatches`, `dispatch_items`, `next_dispatch_number()` RPC
4. `20261226020000_inventory_complaints.sql` — `inventory_items`, `inventory_movements`, `complaints`, atomic `adjust_inventory_stock()` RPC, `next_complaint_number()` RPC
5. `20261226030000_hrms.sql` — `employees` (auto-linked to `profiles`), `attendance` (one per employee per day), `leave_requests`, `holidays`

All tables enable RLS, revoke access from `anon`/`public`, and grant strictly to `authenticated` and `service_role`.

### Bootstrap First Company & Admin

1. In Supabase **Authentication -> Providers -> Email**, disable **Allow new users to sign up**.
2. Create your first user in **Authentication -> Users**.
3. Run this SQL in the SQL Editor (replace the email/company name):

```sql
with new_company as (
  insert into public.companies (id, name)
  values ('00000000-0000-0000-0000-000000000001', 'Your Company Name')
  on conflict (id) do update set name = excluded.name
  returning id
)
insert into public.profiles (id, company_id, email, full_name, role, active)
select u.id, c.id, lower(u.email), 'Admin Name', 'admin'::public.app_role, true
from auth.users u
cross join new_company c
where lower(u.email) = 'admin@yourcompany.com'
on conflict (id) do update set role = 'admin'::public.app_role, active = true;
```

## Deploy Edge Function (`invite-staff`)

```bash
supabase secrets set ALLOWED_ORIGINS="https://plane-builder-saas.vercel.app,http://localhost:5173"
supabase functions deploy invite-staff
```

The function verifies the caller is an active company admin, validates CORS and `redirectTo` against `ALLOWED_ORIGINS`, enforces a per-admin rate limit (10 invites per 10 minutes), and logs `staff.invited` to `activity_logs`.

## Deploy Frontend to Vercel

1. Connect the GitHub repository to Vercel (`main` branch).
2. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` under **Project Settings -> Environment Variables**.
3. Build command: `npm run build` · Output directory: `dist` (SPA rewrites are configured in `vercel.json`).
4. Add your Vercel URL to `ALLOWED_ORIGINS` (Edge Function secret) and Supabase **Authentication -> URL Configuration -> Redirect URLs** (include `/reset-password`).

## Company Profile Requirement for Exports

PDF, Excel, and WhatsApp exports are gated until **Company Name**, a valid **GSTIN**, and **Bank Details** are configured in **Settings**. A setup checklist appears on the Dashboard until all three are complete.

## Built-in Price Lists

- `public/pricelists/lt-lk-esp-2026-08-15.json` — Lauritz Knudsen (L&T)
- `public/pricelists/abb-ep-2026-08-10.json` — ABB Electrification India
- `public/pricelists/siemens-allinone-2026-07-01.json` — Siemens All in One
- `public/pricelists/schneider-2026-06-10.json` — Schneider Electric India

Validate price lists with `npm run validate:pricelists`.
