import test from 'node:test';
import assert from 'node:assert/strict';
import { amountInWords, catKey, num, round2, showDate } from '../src/lib/format.ts';

test('round2 rounds to 2 decimal places', () => {
  assert.equal(round2(12.345), 12.35);
  assert.equal(round2(10.004), 10);
});

test('catKey normalises spaces, case, and trailing footnote marks', () => {
  assert.equal(catKey(' cs 97009 *#^~ '), 'CS97009');
  assert.equal(catKey(null), '');
});

test('num parses currency strings safely', () => {
  assert.equal(num('₹ 12,345.50'), 12345.5);
  assert.equal(num('invalid'), 0);
});

test('showDate formats YYYY-MM-DD as DD-MM-YYYY', () => {
  assert.equal(showDate('2026-08-15'), '15-08-2026');
  assert.equal(showDate('custom'), 'custom');
});

test('amountInWords formats Indian numbering with paise', () => {
  assert.equal(
    amountInWords(16391.97),
    'Rupees Sixteen Thousand Three Hundred Ninety One and Ninety Seven Paise Only'
  );
  assert.equal(amountInWords(0), 'Rupees Zero Only');
});
