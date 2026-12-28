import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  canAccessRoute,
  isAdminRole,
  isAuthLinkError,
  isInviteAuthLink,
  isSessionExpired,
  safeRedirectPath,
  validatePassword,
  validatePasswordMatch,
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
  assert.equal(safeRedirectPath('/accept-invite'), '/dashboard');

  assert.equal(validatePasswordMatch('secret123', 'secret123'), undefined);
  assert.equal(validatePasswordMatch('secret123', 'different'), 'Passwords do not match');

  assert.equal(isAuthLinkError('', ''), false);
  assert.equal(isAuthLinkError('', '#access_token=abc&type=invite'), false);
  assert.equal(isAuthLinkError('', '#error=access_denied&error_code=otp_expired'), true);
  assert.equal(isAuthLinkError('?error_code=otp_expired', ''), true);

  assert.equal(isInviteAuthLink('', '#access_token=abc&type=invite'), true);
  assert.equal(isInviteAuthLink('?type=invite', ''), true);
  assert.equal(isInviteAuthLink('', '#access_token=abc&type=recovery'), false);
});

test('accept-invite route, page copy, StaffAccess redirect, and failed invite rollback are wired properly', () => {
  const appSrc = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.ok(appSrc.includes('path="/accept-invite"'));
  assert.ok(appSrc.includes('path="/reset-password"'));

  const resetSrc = fs.readFileSync(new URL('../src/pages/ResetPassword.tsx', import.meta.url), 'utf8');
  assert.ok(resetSrc.includes('isInviteAuthLink'));
  assert.ok(resetSrc.includes("pathname: '/accept-invite'"));

  const acceptSrc = fs.readFileSync(new URL('../src/pages/AcceptInvite.tsx', import.meta.url), 'utf8');
  assert.ok(acceptSrc.includes('Create a new account'));
  assert.ok(acceptSrc.includes('Email ID'));
  assert.ok(acceptSrc.includes('New password'));
  assert.ok(acceptSrc.includes('Confirm new password'));
  assert.ok(acceptSrc.includes('Create account'));
  assert.ok(acceptSrc.includes('Invitation expired. Ask your admin for a new one.'));
  assert.ok(acceptSrc.includes('PasswordConfirmFields'));
  assert.ok(acceptSrc.includes("nav('/dashboard', { replace: true })"));

  const staffSrc = fs.readFileSync(new URL('../src/pages/StaffAccess.tsx', import.meta.url), 'utf8');
  assert.ok(staffSrc.includes('${window.location.origin}/accept-invite'));
  assert.ok(!staffSrc.includes('/reset-password'));
  assert.ok(!staffSrc.includes("from('staff_invitations').upsert("));

  const fnSrc = fs.readFileSync(new URL('../supabase/functions/invite-staff/index.ts', import.meta.url), 'utf8');
  assert.ok(fnSrc.includes(".from('staff_invitations').delete()"));
  assert.ok(fnSrc.includes('prevInvite'));

  const rpcSql = fs.readFileSync(
    new URL('../supabase/migrations/20261228000000_profile_self_name_update.sql', import.meta.url),
    'utf8',
  );
  assert.ok(rpcSql.includes('update_own_profile_name'));
  assert.ok(rpcSql.includes('revoke all on function public.update_own_profile_name(text) from public, anon;'));
  assert.ok(rpcSql.includes('grant execute on function public.update_own_profile_name(text) to authenticated;'));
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
