import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeEmail,
  normalizeIndianMobile,
  validateAmount,
  validateDate,
  validateEmail,
  validateEwayBillNo,
  validateGstin,
  validateIfsc,
  validateMobile,
  validatePan,
  validatePaymentAmount,
  validatePercent,
  validatePincode,
  validateQuantity,
  validateQuoteForAction,
  validateRequiredColumns,
  validateText,
  validateUploadFile,
} from '../src/lib/validation.ts';

test('validateMobile accepts +91/spaces and stores 10 digits starting 6-9', () => {
  assert.equal(normalizeIndianMobile('+91 98765 43210'), '9876543210');
  assert.deepEqual(validateMobile('+91 98765 43210'), { ok: true, value: '9876543210' });
  assert.equal(validateMobile('5876543210').ok, false);
  assert.equal(validateMobile('98765').ok, false);
  assert.deepEqual(validateMobile('', { required: false }), { ok: true, value: '' });
});

test('validateEmail trims, lowercases, and checks format', () => {
  assert.equal(normalizeEmail('  User@Company.COM '), 'user@company.com');
  assert.deepEqual(validateEmail('  Sales@PanelBuilder.IN '), { ok: true, value: 'sales@panelbuilder.in' });
  assert.equal(validateEmail('bad@domain').ok, false);
  assert.equal(validateEmail('', { required: false }).ok, true);
});

test('validateText enforces non-blank required strings and max length', () => {
  assert.equal(validateText('   ', 'Party name').ok, false);
  assert.equal(validateText('x'.repeat(121), 'Party name', { maxLength: 120 }).ok, false);
  assert.deepEqual(validateText('  Suryoday  ', 'Party name'), { ok: true, value: 'Suryoday' });
  assert.equal(validateText('', 'Address', { required: false }).ok, true);
});

test('validateGstin, validatePan, validateIfsc, and validatePincode enforce Indian formats', () => {
  assert.deepEqual(validateGstin('09aaach7409r1zz'), { ok: true, value: '09AAACH7409R1ZZ' });
  assert.equal(validateGstin('09AAACH7409R1Z').ok, false);

  assert.deepEqual(validatePan('abcde1234f'), { ok: true, value: 'ABCDE1234F' });
  assert.equal(validatePan('12345ABCDE').ok, false);

  assert.deepEqual(validateIfsc('sbin0001234'), { ok: true, value: 'SBIN0001234' });
  assert.equal(validateIfsc('SBIN1001234').ok, false);

  assert.deepEqual(validatePincode('226001'), { ok: true, value: '226001' });
  assert.equal(validatePincode('026001').ok, false);
  assert.equal(validatePincode('22600').ok, false);
});

test('validateAmount, validatePaymentAmount, validateQuantity, and validatePercent enforce numeric rules', () => {
  assert.deepEqual(validateAmount('0', 'Cost', { allowZero: true }), { ok: true, value: 0 });
  assert.deepEqual(validateAmount('123.45', 'Cost'), { ok: true, value: 123.45 });
  assert.equal(validateAmount('123.456', 'Cost').ok, false);
  assert.equal(validateAmount('-1', 'Cost').ok, false);

  assert.deepEqual(validatePaymentAmount('5000', 10000), { ok: true, value: 5000 });
  assert.equal(validatePaymentAmount('0', 10000).ok, false);
  assert.equal(validatePaymentAmount('10001', 10000).ok, false);

  assert.deepEqual(validateQuantity('3', 'Qty'), { ok: true, value: 3 });
  assert.equal(validateQuantity('0', 'Qty').ok, false);
  assert.equal(validateQuantity('1.5', 'Qty').ok, false);
  assert.deepEqual(validateQuantity('0', 'Stock', { allowZero: true }), { ok: true, value: 0 });

  assert.deepEqual(validatePercent('18', 'GST'), { ok: true, value: 18 });
  assert.equal(validatePercent('105', 'Discount').ok, false);
  assert.equal(validatePercent('-5', 'Discount').ok, false);
});

test('validateDate checks valid calendar dates and minimum related record date', () => {
  assert.equal(validateDate('2026-02-30', 'Date').ok, false);
  assert.equal(validateDate('2026-12-10', 'Dispatch date', { minDate: '2026-12-15' }).ok, false);
  assert.deepEqual(validateDate('2026-12-15', 'Dispatch date', { minDate: '2026-12-15' }), {
    ok: true,
    value: '2026-12-15',
  });
});

test('validateUploadFile, validateRequiredColumns, and validateQuoteForAction block invalid files and quotes', () => {
  assert.equal(
    validateUploadFile({ name: 'bad.exe', size: 100, type: 'application/octet-stream' }, {
      allowedExtensions: ['.xlsx', '.csv'],
      maxBytes: 1024 * 1024,
      label: 'Sheet',
    }).ok,
    false,
  );
  assert.equal(
    validateUploadFile({ name: 'huge.xlsx', size: 2 * 1024 * 1024, type: '' }, {
      allowedExtensions: ['.xlsx'],
      maxBytes: 1024 * 1024,
      label: 'Sheet',
    }).ok,
    false,
  );
  assert.ok(validateRequiredColumns(['Cat', 'Desc', 'MRP'], [0, 0, 2], ['Cat No.', 'Description', 'MRP']));
  assert.equal(validateRequiredColumns(['Cat', 'Desc', 'MRP'], [0, 1, 2], ['Cat No.', 'Description', 'MRP']), null);

  const quoteErrs = validateQuoteForAction({
    date: '2026-12-17',
    gstRate: 18,
    party: { name: '', mobile: '123', address: '', gstin: 'INVALID' },
    items: [],
  });
  assert.ok(quoteErrs.partyName);
  assert.ok(quoteErrs.partyMobile);
  assert.ok(quoteErrs.partyGstin);
  assert.ok(quoteErrs.items);
});

test('validateEwayBillNo enforces 12 numeric digits and validateQuoteForAction checks paymentDueDate', () => {
  assert.deepEqual(validateEwayBillNo(''), { ok: true, value: '' });
  assert.deepEqual(validateEwayBillNo('1234 5678 9012'), { ok: true, value: '123456789012' });
  assert.equal(validateEwayBillNo('12345678901').ok, false);
  assert.equal(validateEwayBillNo('12345678901A').ok, false);
  assert.equal(validateEwayBillNo('', { required: true }).ok, false);

  const dueErrs = validateQuoteForAction({
    date: '2026-12-17',
    paymentDueDate: '2026-12-10',
    gstRate: 18,
    party: { name: 'ABC', mobile: '', address: '', gstin: '' },
    items: [{ id: '1', cat: 'X', qty: 1, disc: 0 }],
  });
  assert.ok(dueErrs.paymentDueDate);
});
