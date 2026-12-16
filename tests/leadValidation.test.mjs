import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_COUNTRY,
  DEFAULT_INDIA_STATE,
  getCountryByIso2,
  getCountryOptions,
  getIndiaCities,
  getIndiaDistricts,
  getIndiaStates,
  inferIndiaDistrict,
} from '../src/lib/locations.ts';
import {
  assertValidLeadContact,
  parseLegacyPhone,
  validateLeadContact,
  validateLeadContactSync,
  validatePhoneNumber,
} from '../src/lib/leadValidation.ts';
import { validateLeadBeforeSave } from '../src/services/storage.ts';

function validIndiaLead(overrides = {}) {
  return {
    id: 'lead-1',
    customerName: 'Suryoday Industrial Panels',
    country: 'IN',
    mobileCountry: 'IN',
    mobile: '9876543210',
    alternateCountry: 'IN',
    alternateMobile: '',
    email: '',
    address: 'Plot 14, Industrial Area',
    state: 'Uttar Pradesh',
    district: 'Lucknow',
    city: 'Lucknow',
    pincode: '226001',
    source: 'Direct Call',
    requirementNotes: '',
    nextFollowUpDate: '2026-12-20',
    followUpLogs: [],
    siteVisits: [],
    status: 'New',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    ...overrides,
  };
}

test('country options include +91 India default with flag and UP preloaded districts', () => {
  const countries = getCountryOptions();
  assert.equal(countries[0].iso2, DEFAULT_COUNTRY);
  assert.equal(countries[0].callingCode, '91');
  assert.ok(countries[0].flag.length > 0);
  assert.equal(getCountryByIso2('US')?.callingCode, '1');

  const states = getIndiaStates();
  assert.equal(states.length, 36);
  assert.ok(states.includes(DEFAULT_INDIA_STATE));

  const upDistricts = getIndiaDistricts(DEFAULT_INDIA_STATE);
  assert.equal(upDistricts.length, 75);
  assert.ok(upDistricts.includes('Lucknow'));
  assert.ok(upDistricts.includes('Prayagraj'));
  assert.ok(upDistricts.includes('Ayodhya'));
  assert.ok(upDistricts.includes('Kanpur Nagar'));

  assert.ok(getIndiaCities('Uttar Pradesh', 'Lucknow').includes('Lucknow'));
  assert.ok(getIndiaCities('Uttar Pradesh', 'Kanpur Nagar').includes('Bilhaur'));
});

test('India mobile enforces digits-only 10 digits starting 6-9 and other countries use libphonenumber-js', () => {
  assert.equal(validatePhoneNumber('9876543210', 'IN', true), null);
  assert.equal(validatePhoneNumber('6000000000', 'IN', true), null);
  assert.ok(validatePhoneNumber('5876543210', 'IN', true));
  assert.ok(validatePhoneNumber('987654321', 'IN', true));
  assert.ok(validatePhoneNumber('98765432101', 'IN', true));
  assert.ok(validatePhoneNumber('98765-43210', 'IN', true));
  assert.ok(validatePhoneNumber('', 'IN', true));

  // Non-India countries validated via libphonenumber-js rules
  assert.equal(validatePhoneNumber('4155552671', 'US', true), null);
  assert.ok(validatePhoneNumber('12345', 'US', true));
  assert.ok(validatePhoneNumber('415-555-2671', 'US', true));

  // Optional alternate mobile skips empty, validates when filled
  assert.equal(validatePhoneNumber('', 'IN', false), null);
  assert.ok(validatePhoneNumber('1234567890', 'IN', false));
  assert.equal(validatePhoneNumber('7987654321', 'IN', false), null);
});

test('email validates optional name@domain.tld format', () => {
  assert.deepEqual(validateLeadContactSync(validIndiaLead({ email: '' })), {});
  assert.deepEqual(validateLeadContactSync(validIndiaLead({ email: 'ops@setu-solar.co.in' })), {});

  for (const bad of ['abc', 'name@domain', 'name@domain.c', 'bad email@test.com', '@domain.com']) {
    const errs = validateLeadContactSync(validIndiaLead({ email: bad }));
    assert.ok(errs.email, `expected email error for ${bad}`);
  }
});

test('dependent State -> District -> City rules reject invalid hierarchy and missing City', async () => {
  const missingCity = validateLeadContactSync(validIndiaLead({ city: '' }));
  assert.ok(missingCity.city);

  const wrongDistrict = validateLeadContactSync(
    validIndiaLead({ state: 'Uttar Pradesh', district: 'Mumbai', city: 'Mumbai', pincode: '' }),
  );
  assert.ok(wrongDistrict.district);
  assert.ok(wrongDistrict.city);

  const wrongCity = validateLeadContactSync(
    validIndiaLead({ state: 'Uttar Pradesh', district: 'Lucknow', city: 'Varanasi', pincode: '' }),
  );
  assert.ok(wrongCity.city);

  const usValid = await validateLeadContact(
    validIndiaLead({
      country: 'US',
      mobileCountry: 'US',
      mobile: '4155552671',
      state: 'California',
      district: '',
      city: 'Los Angeles',
      pincode: '90001',
    }),
  );
  assert.deepEqual(usValid, {});

  const usBadCity = await validateLeadContact(
    validIndiaLead({
      country: 'US',
      mobileCountry: 'US',
      mobile: '4155552671',
      state: 'California',
      district: '',
      city: 'NotARealCityXYZ',
      pincode: '',
    }),
  );
  assert.ok(usBadCity.city);
});

test('India pincode validates 6 digits not starting with 0 and matches selected State + District', () => {
  assert.deepEqual(validateLeadContactSync(validIndiaLead({ pincode: '' })), {});
  assert.deepEqual(validateLeadContactSync(validIndiaLead({ pincode: '226001' })), {});

  const startsZero = validateLeadContactSync(validIndiaLead({ pincode: '026001' }));
  assert.ok(startsZero.pincode);

  const wrongStatePin = validateLeadContactSync(validIndiaLead({ pincode: '400001' }));
  assert.match(wrongStatePin.pincode ?? '', /Mumbai, Maharashtra/);

  const wrongDistPin = validateLeadContactSync(
    validIndiaLead({ state: 'Uttar Pradesh', district: 'Lucknow', city: 'Lucknow', pincode: '208001' }),
  );
  assert.match(wrongDistPin.pincode ?? '', /Kanpur Nagar/);
});

test('backend storage validation blocks invalid new/edited leads while preserving legacy metadata saves', async () => {
  await assert.rejects(
    () => validateLeadBeforeSave(validIndiaLead({ mobile: '5123456789' })),
    /10 digits starting with 6-9/,
  );
  await assert.rejects(
    () => assertValidLeadContact(validIndiaLead({ pincode: '400001' })),
    /Mumbai, Maharashtra/,
  );

  // Legacy saved lead missing new optional fields can still log a follow-up without changing contact info
  const legacySaved = {
    id: 'legacy-1',
    customerName: 'Old Customer',
    mobile: '+91 9876543210',
    alternateMobile: '',
    email: '',
    address: '',
    city: 'Lucknow',
    district: '',
    state: 'Uttar Pradesh',
    pincode: '226001',
    source: 'Direct Call',
    requirementNotes: '',
    nextFollowUpDate: '2026-12-20',
    followUpLogs: [],
    siteVisits: [],
    status: 'New',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
  await validateLeadBeforeSave(
    { ...legacySaved, status: 'Contacted', updatedAt: '2026-12-16T00:00:00.000Z' },
    legacySaved,
  );

  // Legacy helpers parse old numbers & infer district cleanly when opening edit form
  assert.deepEqual(parseLegacyPhone('+91 9876543210'), { country: 'IN', digits: '9876543210' });
  assert.deepEqual(parseLegacyPhone('+1 415 555 2671'), { country: 'US', digits: '4155552671' });
  assert.equal(inferIndiaDistrict('Uttar Pradesh', 'Lucknow', '226001'), 'Lucknow');
});
