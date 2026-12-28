import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { getCompanySetupStatus } from '../src/lib/operations.ts';
import { computePageMeta, paginateRows } from '../src/lib/pagination.ts';

const ROOT = resolve(import.meta.dirname, '..');

test('getCompanySetupStatus flags missing name, invalid GSTIN, and missing bank details', () => {
  const empty = getCompanySetupStatus({ name: '   ', gstin: '', bankDetails: '' });
  assert.equal(empty.complete, false);
  assert.deepEqual(empty.missingLabels, ['Company Name', 'Valid GSTIN', 'Bank Details']);
  assert.match(empty.blockMessage, /Company Name/);
  assert.match(empty.blockMessage, /Valid GSTIN/);
  assert.match(empty.blockMessage, /Bank Details/);

  const badGstin = getCompanySetupStatus({
    name: 'Acme Switchgear Pvt Ltd',
    gstin: 'INVALID123',
    bankDetails: 'HDFC Bank A/C 1234567890 IFSC HDFC0001234',
  });
  assert.equal(badGstin.complete, false);
  assert.deepEqual(badGstin.missingLabels, ['Valid GSTIN']);
  assert.ok(badGstin.items.find((i) => i.key === 'gstin')?.error);

  const missingBank = getCompanySetupStatus({
    name: 'Acme Switchgear Pvt Ltd',
    gstin: '09AAACH7409R1ZZ',
    bankDetails: '   ',
  });
  assert.equal(missingBank.complete, false);
  assert.deepEqual(missingBank.missingLabels, ['Bank Details']);

  const ok = getCompanySetupStatus({
    name: 'Acme Switchgear Pvt Ltd',
    gstin: '09AAACH7409R1ZZ',
    bankDetails: 'HDFC Bank A/C 1234567890 IFSC HDFC0001234',
  });
  assert.equal(ok.complete, true);
  assert.deepEqual(ok.missingLabels, []);
  assert.equal(ok.blockMessage, '');
});

test('computePageMeta and paginateRows handle empty lists, clamping, and slicing', () => {
  const emptyMeta = computePageMeta(0, 3, 25);
  assert.equal(emptyMeta.page, 1);
  assert.equal(emptyMeta.totalPages, 1);
  assert.equal(emptyMeta.startIndex, 0);
  assert.equal(emptyMeta.endIndex, 0);
  assert.equal(emptyMeta.label, '0 records');

  const rows = Array.from({ length: 60 }, (_, idx) => idx + 1);
  const p1 = paginateRows(rows, 1, 25);
  assert.equal(p1.items.length, 25);
  assert.equal(p1.items[0], 1);
  assert.equal(p1.items[24], 25);
  assert.equal(p1.meta.totalPages, 3);
  assert.equal(p1.meta.label, 'Showing 1–25 of 60');

  const p3 = paginateRows(rows, 99, 25);
  assert.equal(p3.meta.page, 3);
  assert.equal(p3.items.length, 10);
  assert.equal(p3.items[0], 51);
  assert.equal(p3.items[9], 60);
  assert.equal(p3.meta.label, 'Showing 51–60 of 60');

  const clampedLow = paginateRows(rows, -5, 25);
  assert.equal(clampedLow.meta.page, 1);
  assert.equal(clampedLow.items[0], 1);

  const safeSize = computePageMeta(10, 1, 0);
  assert.equal(safeSize.pageSize, 1);
  assert.equal(safeSize.totalPages, 10);
});

test('invite-staff Edge Function restricts CORS and redirectTo and enforces rate limiting', () => {
  const fnPath = resolve(ROOT, 'supabase/functions/invite-staff/index.ts');
  const src = readFileSync(fnPath, 'utf8');

  assert.doesNotMatch(src, /Access-Control-Allow-Origin['"]\s*:\s*['"]\*/);
  assert.match(src, /ALLOWED_ORIGINS/);
  assert.match(src, /isRedirectAllowed/);
  assert.match(src, /Origin not allowed/);
  assert.match(src, /status:\s*403/);
  assert.match(src, /status:\s*429/);
  assert.match(src, /Retry-After/);
  assert.match(src, /RATE_LIMIT_MAX_INVITES/);
});

test('.env.example and README document setup, roles, migrations, and deploy steps', () => {
  const envPath = resolve(ROOT, '.env.example');
  const readmePath = resolve(ROOT, 'README.md');
  assert.ok(existsSync(envPath), '.env.example should exist');
  assert.ok(existsSync(readmePath), 'README.md should exist');

  const envSrc = readFileSync(envPath, 'utf8');
  assert.match(envSrc, /VITE_SUPABASE_URL=/);
  assert.match(envSrc, /VITE_SUPABASE_PUBLISHABLE_KEY=/);
  assert.doesNotMatch(envSrc, /VITE_SUPABASE_SERVICE_ROLE_KEY/);

  const readme = readFileSync(readmePath, 'utf8');
  for (const term of ['admin', 'sales', 'store', 'technician', 'ALLOWED_ORIGINS', 'migrations', '.env.example']) {
    assert.match(readme, new RegExp(term, 'i'), `README should mention ${term}`);
  }
});
