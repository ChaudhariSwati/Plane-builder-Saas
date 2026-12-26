import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  canAccessRoute,
  isAdminRole,
  isSessionExpired,
  safeRedirectPath,
  validatePassword,
} from '../src/lib/auth.ts';

test('canAccessRoute enforces admin-only pages and role allowlists', () => {
  assert.equal(isAdminRole('admin'), true);
  assert.equal(isAdminRole('sales'), false);

  // Admin can access everything
  for (const path of ['/dashboard', '/leads', '/quotes', '/payments', '/inventory', '/dispatch', '/complaints', '/hrms', '/reports', '/price-lists', '/settings', '/team', '/activity-log']) {
    assert.equal(canAccessRoute('admin', path), true);
  }

  // Sales: sales + payments only, no admin/store/complaints
  assert.equal(canAccessRoute('sales', '/leads'), true);
  assert.equal(canAccessRoute('sales', '/quotes/q1'), true);
  assert.equal(canAccessRoute('sales', '/payments'), true);
  assert.equal(canAccessRoute('sales', '/inventory'), false);
  assert.equal(canAccessRoute('sales', '/settings'), false);
  assert.equal(canAccessRoute('sales', '/team'), false);
  assert.equal(canAccessRoute('sales', '/activity-log'), false);
  assert.equal(canAccessRoute('sales', '/reports'), false);

  // Store: inventory + dispatch
  assert.equal(canAccessRoute('store', '/inventory'), true);
  assert.equal(canAccessRoute('store', '/dispatch'), true);
  assert.equal(canAccessRoute('store', '/payments'), false);
  assert.equal(canAccessRoute('store', '/hrms'), false);

  // Technician: dashboard + complaints
  assert.equal(canAccessRoute('technician', '/complaints'), true);
  assert.equal(canAccessRoute('technician', '/dashboard'), true);
  assert.equal(canAccessRoute('technician', '/quotes'), false);
  assert.equal(canAccessRoute('technician', '/team'), false);

  // Missing role denies all
  assert.equal(canAccessRoute(null, '/dashboard'), false);
});

test('isSessionExpired, validatePassword, and safeRedirectPath behave safely', () => {
  assert.equal(isSessionExpired(null), false);
  assert.equal(isSessionExpired({ expires_at: 1000 }, 2_000_000), true);
  assert.equal(isSessionExpired({ expires_at: 3000 }, 2_000_000), false);

  assert.equal(validatePassword('').ok, false);
  assert.equal(validatePassword('short').ok, false);
  assert.equal(validatePassword('strongpass1').ok, true);

  assert.equal(safeRedirectPath('/quotes/123?tab=1'), '/quotes/123?tab=1');
  assert.equal(safeRedirectPath('https://evil.example'), '/dashboard');
  assert.equal(safeRedirectPath('//evil.example'), '/dashboard');
  assert.equal(safeRedirectPath('/login'), '/dashboard');
  assert.equal(safeRedirectPath('/reset-password'), '/dashboard');
});

test('Supabase migration enables RLS, revokes anon access, and scopes policies to company', () => {
  const sql = fs.readFileSync(
    new URL('../supabase/migrations/20261225000000_auth_companies_profiles.sql', import.meta.url),
    'utf8',
  );
  assert.ok(sql.includes('alter table public.companies enable row level security;'));
  assert.ok(sql.includes('alter table public.profiles enable row level security;'));
  assert.ok(sql.includes('alter table public.staff_invitations enable row level security;'));
  assert.ok(sql.includes('alter table public.activity_logs enable row level security;'));
  assert.ok(sql.includes('revoke all on public.profiles from public, anon;'));
  assert.ok(sql.includes('grant select, insert, update, delete on public.profiles to authenticated;'));
  assert.ok(sql.includes('is_company_admin()'));
  assert.ok(sql.includes('current_company_id()'));
  assert.ok(sql.includes('handle_invited_user_signup()'));
});
