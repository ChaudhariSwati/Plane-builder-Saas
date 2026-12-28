import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildCompanyShareSnapshot,
  buildShareUrl,
  generateShareToken,
  getShareLinkState,
  isValidShareToken,
} from '../src/lib/quoteShare.ts';
import { collectNotifications, filterNotificationsForRole, getNotificationTabsForRole } from '../src/lib/operations.ts';
import { rowToQuote } from '../src/lib/supabaseMappers.ts';

test('generateShareToken creates unguessable URL-safe 256-bit tokens', () => {
  const t1 = generateShareToken();
  const t2 = generateShareToken();
  assert.notEqual(t1, t2);
  assert.equal(isValidShareToken(t1), true);
  assert.equal(t1.length >= 43, true);
  assert.equal(isValidShareToken('short'), false);
  assert.equal(isValidShareToken('bad token with spaces!'.repeat(2)), false);
  assert.equal(buildShareUrl(t1, 'https://plane-builder-saas.vercel.app/'), `https://plane-builder-saas.vercel.app/q/${t1}`);
});

test('getShareLinkState and buildCompanyShareSnapshot handle expiry, revocation, and public fields only', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');
  assert.equal(getShareLinkState({}, now), 'active');
  assert.equal(getShareLinkState({ expiresAt: '2026-12-29T00:00:00Z' }, now), 'active');
  assert.equal(getShareLinkState({ expiresAt: '2026-12-27T00:00:00Z' }, now), 'expired');
  assert.equal(getShareLinkState({ revokedAt: '2026-12-28T10:00:00Z', expiresAt: '2027-01-01T00:00:00Z' }, now), 'revoked');

  const snap = buildCompanyShareSnapshot({
    name: ' Acme Panels ',
    address: 'Noida',
    phone: '9876543210',
    email: 'sales@acme.in',
    gstin: '09aaach7409r1zz',
    logo: '',
    terms: 'Net 30',
    bankDetails: 'HDFC 1234',
    quotePrefix: 'Q-',
    nextQuoteNo: 99,
    defaultGst: 18,
    planName: 'Pro plan',
  });
  assert.deepEqual(Object.keys(snap).sort(), ['address', 'bankDetails', 'email', 'gstin', 'logo', 'name', 'phone', 'terms']);
  assert.equal(snap.name, 'Acme Panels');
  assert.equal(snap.gstin, '09AAACH7409R1ZZ');
});

test('customer quote response maps cleanly and surfaces in notifications for admin/sales only', () => {
  const quote = rowToQuote(
    {
      id: 'q1',
      company_id: 'c1',
      created_by: 'u1',
      number: 'Q-0001',
      date: '2026-12-20',
      valid_until: '2027-01-05',
      payment_due_date: null,
      party_name: 'Delta Industries',
      party_mobile: '9876543210',
      party_address: 'Pune',
      party_gstin: '',
      gst_rate: 18,
      tax_type: 'cgst_sgst',
      mrp_total: 1000,
      discount_total: 0,
      net_total: 1000,
      tax_total: 180,
      grand_total: 1180,
      terms: 'Standard',
      notes: '',
      lead_id: null,
      status: 'Approved',
      reserved_by_cat: null,
      revision_group_id: null,
      revision_no: null,
      parent_quote_id: null,
      superseded_by_quote_id: null,
      customer_response_status: 'accepted',
      customer_response_note: 'Please proceed with PO #42',
      customer_responded_at: '2026-12-28T10:00:00Z',
      created_at: '2026-12-20T09:00:00Z',
      updated_at: '2026-12-28T10:00:00Z',
    },
    [],
  );
  assert.equal(quote.customerResponseStatus, 'accepted');
  assert.equal(quote.customerResponseNote, 'Please proceed with PO #42');

  const alerts = collectNotifications(
    { leads: [], quotes: [quote], payments: [], inventory: [], complaints: [] },
    '2026-12-28',
  );
  const qAlert = alerts.find((a) => a.category === 'quote');
  assert.ok(qAlert);
  assert.match(qAlert.title, /Quote accepted: Q-0001/);
  assert.match(qAlert.detail, /PO #42/);
  assert.equal(qAlert.to, '/quotes/q1');

  assert.equal(filterNotificationsForRole(alerts, 'sales').length, 1);
  assert.equal(filterNotificationsForRole(alerts, 'admin').length, 1);
  assert.equal(filterNotificationsForRole(alerts, 'store').length, 0);
  assert.equal(filterNotificationsForRole(alerts, 'technician').length, 0);
  assert.ok(getNotificationTabsForRole('sales').some((t) => t.key === 'quote'));
  assert.ok(!getNotificationTabsForRole('store').some((t) => t.key === 'quote'));
});

test('quote share migration revokes anon, enables RLS, and Edge Function enforces rate limit & no staff leak', () => {
  const sql = fs.readFileSync(
    new URL('../supabase/migrations/20261228010000_quote_share_links.sql', import.meta.url),
    'utf8',
  );
  assert.ok(sql.includes('alter table public.quote_share_links enable row level security;'));
  assert.ok(sql.includes('alter table public.quote_share_rate_limits enable row level security;'));
  assert.ok(sql.includes('revoke all on public.quote_share_links from public, anon;'));
  assert.ok(sql.includes('revoke all on public.quote_share_rate_limits from public, anon, authenticated;'));
  assert.ok(sql.includes('grant execute on function public.check_share_rate_limit(text, integer, integer) to service_role;'));

  const fnSrc = fs.readFileSync(
    new URL('../supabase/functions/public-quote/index.ts', import.meta.url),
    'utf8',
  );
  assert.ok(fnSrc.includes('check_share_rate_limit'));
  assert.ok(fnSrc.includes('429'));
  assert.ok(fnSrc.includes('quote.customer_accepted'));
  assert.ok(fnSrc.includes('quote.customer_rejected'));
  assert.doesNotMatch(fnSrc, /Access-Control-Allow-Origin['"]\s*:\s*['"]\*/);
  assert.ok(fnSrc.includes('ALLOWED_ORIGINS'));
  assert.ok(!fnSrc.includes('created_by'));
  assert.ok(!fnSrc.includes('lead_id'));

  const appSrc = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.ok(appSrc.includes('path="/q/:token"'));
});
