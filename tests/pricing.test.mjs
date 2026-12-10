import test from 'node:test';
import assert from 'node:assert/strict';
import { PriceIndex, lineTotals, parseQuery, quoteTotals } from '../src/lib/pricing.ts';

const ltMeta = {
  id: 'lt-test',
  brand: 'L&T (Lauritz Knudsen)',
  name: 'ESP Test',
  effectiveDate: '2026-08-15',
  itemCount: 3,
  defaultDiscount: 65,
  enabled: true,
  source: 'builtin',
};

const abbMeta = {
  id: 'abb-test',
  brand: 'ABB',
  name: 'ABB Test',
  effectiveDate: '2026-08-10',
  itemCount: 3,
  defaultDiscount: 0,
  enabled: true,
  source: 'builtin',
};

const disabledMeta = {
  id: 'disabled-test',
  brand: 'Disabled Brand',
  name: 'Disabled',
  effectiveDate: '2026-01-01',
  itemCount: 1,
  defaultDiscount: 0,
  enabled: false,
  source: 'builtin',
};

const index = new PriceIndex([
  {
    meta: ltMeta,
    rows: [
      ['CS97009', '4 Pole Power Contactor 18A', 2220, { c: 'Contactor', a: 18, p: 4 }],
      ['DN1-100D', 'MCCB 100A 4P 36kA', 12000, { c: 'MCCB', a: 100, p: 4, k: 36, f: ['DN1'] }],
      ['DN1-SP4', '4P Spreader Link Kit DN1', 850, { c: 'MCCB Accessory', p: 4, f: ['DN1'], t: 'Spreader' }],
    ],
  },
  {
    meta: abbMeta,
    rows: [
      ['1SBL901074R□□10', 'AF Contactor Coil Placeholder', 4500, { c: 'Contactor', p: 3 }],
      ['1SDA067424R1', 'Tmax XT3 MCCB 100A 4P 36kA', 29460, { c: 'MCCB', a: 100, p: 4, k: 36, f: ['XT3'] }],
    ],
  },
  {
    meta: disabledMeta,
    rows: [['HIDDEN-1', 'Should not appear', 100, { c: 'MCB' }]],
  },
]);

test('parseQuery extracts category, amps, poles, kA, curve, and brand', () => {
  const parsed = parseQuery('mccb 100 a 4p 36ka lt');
  assert.equal(parsed.f.category, 'MCCB');
  assert.equal(parsed.f.amps, 100);
  assert.equal(parsed.f.poles, 4);
  assert.equal(parsed.f.ka, 36);
  assert.equal(parsed.f.brand, 'L&T');

  const mcb = parseQuery('mcb c curve 32a sp');
  assert.equal(mcb.f.category, 'MCB');
  assert.equal(mcb.f.curve, 'C');
  assert.equal(mcb.f.amps, 32);
  assert.equal(mcb.f.poles, 1);
});

test('PriceIndex.find supports exact, placeholder □, and suffix matching, ignoring disabled lists', () => {
  const exact = index.find('CS97009');
  assert.equal(exact.length, 1);
  assert.equal(exact[0].suffix, '');

  const suffixed = index.find('CS97009B000');
  assert.equal(suffixed.length, 1);
  assert.equal(suffixed[0].row[0], 'CS97009');
  assert.equal(suffixed[0].suffix, 'B000');

  const wildcard = index.find('1SBL901074R8010');
  assert.equal(wildcard.length, 1);
  assert.equal(wildcard[0].row[0], '1SBL901074R□□10');

  assert.equal(index.find('HIDDEN-1').length, 0);
});

test('PriceIndex.search ranks by natural language filters and finds MCCB accessories', () => {
  const hits = index.search('mccb 100a 4p 36ka');
  assert.equal(hits.length, 2);

  const acc = index.accessoriesFor({ cat: 'DN1-100D', listId: 'lt-test' });
  assert.ok(acc);
  assert.deepEqual(acc.frame, ['DN1']);
  assert.equal(acc.groups.length, 1);
  assert.equal(acc.groups[0][0], 'Spreader');
  assert.equal(acc.groups[0][1][0].row[0], 'DN1-SP4');
});

test('lineTotals and quoteTotals compute net rate, discount, GST, and grand total', () => {
  const item1 = { id: '1', cat: 'CS97009', desc: 'Contactor', brand: 'L&T', listId: 'lt-test', mrp: 2220, qty: 2, disc: 65 };
  const item2 = { id: '2', cat: '1SDA067424R1', desc: 'MCCB', brand: 'ABB', listId: 'abb-test', mrp: 1000, qty: 1, disc: 10 };

  assert.deepEqual(lineTotals(item1), { netRate: 777, amount: 1554, mrpTotal: 4440 });

  const totals = quoteTotals({
    id: 'q1',
    number: 'Q-1',
    date: '2026-08-15',
    party: { name: 'Test', mobile: '', address: '', gstin: '' },
    items: [item1, item2],
    gstRate: 18,
    notes: '',
    createdAt: '2026-08-15T00:00:00Z',
    updatedAt: '2026-08-15T00:00:00Z',
  });

  assert.deepEqual(totals, {
    mrpTotal: 5440,
    discount: 2986,
    net: 2454,
    gst: 441.72,
    grand: 2895.72,
  });
});
