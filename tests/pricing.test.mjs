import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PriceIndex,
  editDistance,
  formatCatalogueDescription,
  lineTotals,
  parseQuery,
  quoteTaxBreakdown,
  quoteTotals,
} from '../src/lib/pricing.ts';
import { addDaysISO, round2 } from '../src/lib/format.ts';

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
      ['CS97009AUX', 'Auxiliary Relay Block 24V', 650, { c: 'Contactor' }],
      ['OLR-18', 'Thermal Overload Relay 12-18A', 1450, { c: 'Overload relay', a: 18 }],
      ['ISO-63', '63A 4P Modular Isolator Switch', 1100, { c: 'Isolator', a: 63, p: 4 }],
      ['CO-63A', '63A 4P Changeover Switch', 3200, { c: 'Changeover', a: 63, p: 4 }],
      ['CO-100A', '100A 4P Change Over Switch', 4800, { c: 'Changeover', a: 100, p: 4 }],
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

test('bug 1: contacter and isolater match via typo tolerance while respecting edit bounds and never fuzzing Cat Nos', () => {
  assert.equal(editDistance('conatctor', 'contactor', 2), 1);

  const contacter = index.searchDetails('contacter');
  assert.equal(contacter.isFuzzy, true);
  assert.ok(contacter.hits.some((h) => h.row[0] === 'CS97009'));

  const isolater = index.searchDetails('isolater');
  assert.equal(isolater.isFuzzy, true);
  assert.ok(isolater.hits.some((h) => h.row[0] === 'ISO-63'));

  // Under 4 chars: 0 edits allowed ("acx" must not fuzzy-match "acb" or "aux").
  assert.equal(index.searchDetails('acx').hits.length, 0);

  // 4-7 chars: max 1 edit ("rely" matches "relay", 2-edit "rlxyz" does not).
  assert.equal(index.searchDetails('rely').isFuzzy, true);
  assert.equal(index.searchDetails('rlxyz').hits.length, 0);

  // Numbers / Cat Nos never fuzzy-match.
  assert.equal(index.searchDetails('CS97008').hits.length, 0);
  assert.equal(index.searchDetails('1SDA067424R9').hits.length, 0);
});

test('bug 2: inferred category word like relay boosts rank without hiding matching non-category items; dropdown stays strict', () => {
  const relayHits = index.searchDetails('relay');
  assert.equal(relayHits.isFuzzy, false);
  const cats = relayHits.hits.map((h) => h.row[0]);
  assert.ok(cats.includes('OLR-18'));
  assert.ok(cats.includes('CS97009AUX'));
  // Overload relay boosted above non-Overload-relay text match
  assert.equal(cats[0], 'OLR-18');

  // Strict dropdown category still excludes other categories
  const strictOnly = index.searchDetails('relay', { category: 'Overload relay' });
  assert.deepEqual(strictOnly.hits.map((h) => h.row[0]), ['OLR-18']);
});

test('bug 3: change over, changeover, change-over, plurals, and spaced units yield identical results and facets', () => {
  const a = index.searchDetails('changeover').hits.map((h) => h.row[0]);
  const b = index.searchDetails('change over').hits.map((h) => h.row[0]);
  const c = index.searchDetails('change-over').hits.map((h) => h.row[0]);
  assert.deepEqual(a, ['CO-63A', 'CO-100A']);
  assert.deepEqual(b, a);
  assert.deepEqual(c, a);

  assert.deepEqual(
    [...index.facets('change over', {}).amps.keys()].sort(),
    [...index.facets('changeover', {}).amps.keys()].sort(),
  );

  // Plurals & units normalisation
  const pluralUnit = index.search('contactors 18 amps');
  assert.equal(pluralUnit[0].row[0], 'CS97009');
});

test('ranking: exact Cat No > prefix > whole word > word prefix > substring > fuzzy, and facets match search', () => {
  const rankIdx = new PriceIndex([
    {
      meta: ltMeta,
      rows: [
        ['RELAY', 'Generic Switchgear Item', 100, {}],
        ['RELAY-24', '24V Coil Unit', 200, {}],
        ['X-1', 'Power Relay Module', 300, {}],
        ['X-2', 'Relayboard Controller', 400, {}],
        ['X-3', 'Subrelayx Accessory', 500, {}],
        ['X-4', 'Relys Timing Block', 600, {}],
      ],
    },
  ]);

  const ranked = rankIdx.search('relay').map((h) => h.row[0]);
  assert.deepEqual(ranked, ['RELAY', 'RELAY-24', 'X-1', 'X-2', 'X-3']);
  assert.equal(rankIdx.facets('contacter', {}).category.get('Contactor'), undefined);
  assert.equal(index.facets('contacter', {}).category.get('Contactor'), 3);
  assert.equal(index.facets('relay', {}).category.get('Contactor'), 1);
  assert.equal(index.facets('relay', {}).category.get('Overload relay'), 1);
});

test('performance: searchDetails and facets complete under 50 ms on 15,000 items', () => {
  const bulkRows = [];
  for (let i = 0; i < 15000; i++) {
    bulkRows.push([
      `CAT-${i}`,
      `Modular Contactor Isolator Relay ${i % 100}A ${i % 2 ? '4P' : '3P'}`,
      1000 + i,
      { c: i % 3 === 0 ? 'Contactor' : 'Isolator', a: (i % 10) * 10 + 10, p: i % 2 ? 4 : 3 },
    ]);
  }
  const bigIndex = new PriceIndex([{ meta: ltMeta, rows: bulkRows }]);
  // Warm up V8 JIT then measure searchDetails + facets per keystroke
  bigIndex.searchDetails('contacter 4p');
  bigIndex.facets('contacter 4p', {});
  const t0 = performance.now();
  const res = bigIndex.searchDetails('contacter 4p');
  const tSearch = performance.now() - t0;
  const t1 = performance.now();
  const fac = bigIndex.facets('contacter 4p', {});
  const tFacets = performance.now() - t1;
  assert.ok(res.hits.length > 0);
  assert.ok(fac.category.size > 0);
  assert.ok(tSearch < 50, `Expected search < 50 ms, got ${tSearch.toFixed(2)} ms`);
  assert.ok(tFacets < 50, `Expected facets < 50 ms, got ${tFacets.toFixed(2)} ms`);
});

test('formatCatalogueDescription appends missing rating, poles, and kA without duplicating existing specs', () => {
  assert.equal(
    formatCatalogueDescription('3 Pole Power Contactors · 20 1NC', { c: 'Contactor', a: 20, p: 3 }),
    '3 Pole Power Contactors · 20 1NC (20A)',
  );
  assert.equal(
    formatCatalogueDescription('Power Contactor', { c: 'Contactor', a: 20, p: 3 }),
    'Power Contactor (20A, 3P)',
  );
  assert.equal(
    formatCatalogueDescription('MCCB 100A 4P 36kA', { c: 'MCCB', a: 100, p: 4, k: 36 }),
    'MCCB 100A 4P 36kA',
  );
  assert.equal(
    formatCatalogueDescription('MCCB DN1', { c: 'MCCB', a: 100, p: 4, k: 36 }, 'B000'),
    'MCCB DN1 (100A, 4P, 36kA) (suffix B000)',
  );
});

test('quoteTaxBreakdown auto-detects CGST+SGST vs IGST from GSTINs, allows manual split when missing, and keeps old quote totals exact', () => {
  assert.equal(addDaysISO('2026-12-17', 15), '2027-01-01');

  const legacyQuote = {
    id: 'old-q',
    number: 'Q-0010',
    date: '2026-12-01',
    party: { name: 'Legacy', mobile: '9876543210', address: 'Lucknow', gstin: '' },
    items: [{ id: '1', cat: 'C1', desc: 'Item', brand: 'L&T', listId: 'l1', mrp: 100.05, qty: 1, disc: 0 }],
    gstRate: 18,
    notes: '',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  };
  const baseTotals = quoteTotals(legacyQuote);
  const intra = quoteTaxBreakdown(legacyQuote, '09ABCDE1234F1Z5');
  assert.equal(intra.isAuto, false);
  assert.equal(intra.taxType, 'cgst_sgst');
  assert.equal(round2(intra.cgst + intra.sgst), baseTotals.gst);
  assert.equal(intra.grand, baseTotals.grand);

  const manualIgst = quoteTaxBreakdown({ ...legacyQuote, taxType: 'igst' }, '09ABCDE1234F1Z5');
  assert.equal(manualIgst.taxType, 'igst');
  assert.equal(manualIgst.igst, baseTotals.gst);
  assert.equal(manualIgst.grand, baseTotals.grand);

  const sameStateAuto = quoteTaxBreakdown(
    { ...legacyQuote, party: { ...legacyQuote.party, gstin: '09XYZAB1234C1Z1' } },
    '09ABCDE1234F1Z5',
  );
  assert.equal(sameStateAuto.isAuto, true);
  assert.equal(sameStateAuto.taxType, 'cgst_sgst');

  const interStateAuto = quoteTaxBreakdown(
    { ...legacyQuote, party: { ...legacyQuote.party, gstin: '27XYZAB1234C1Z1' } },
    '09ABCDE1234F1Z5',
  );
  assert.equal(interStateAuto.isAuto, true);
  assert.equal(interStateAuto.taxType, 'igst');
  assert.equal(interStateAuto.igst, baseTotals.gst);
});
