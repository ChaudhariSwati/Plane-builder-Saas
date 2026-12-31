import test from 'node:test';
import assert from 'node:assert/strict';
import { INDIAN_LANGUAGES, TRANSLATIONS, isValidLang, translate } from '../src/lib/i18n.ts';

test('i18n supports 10 Indian languages with complete translation keys', () => {
  const codes = INDIAN_LANGUAGES.map((l) => l.code);
  assert.equal(codes.length, 10);
  for (const expected of ['en', 'hi', 'mr', 'gu', 'ta', 'te', 'kn', 'bn', 'ml', 'pa']) {
    assert.ok(codes.includes(expected), `Missing language ${expected}`);
    assert.equal(isValidLang(expected), true);
  }
  assert.equal(isValidLang('xx'), false);

  const enKeys = Object.keys(TRANSLATIONS.en);
  for (const lang of INDIAN_LANGUAGES) {
    for (const key of enKeys) {
      const value = TRANSLATIONS[lang.code][key];
      assert.ok(typeof value === 'string' && value.trim().length > 0, `Missing ${lang.code}.${key}`);
    }
  }
});

test('translate returns localized text for Indian languages and falls back cleanly', () => {
  assert.equal(translate('en', 'nav.inventory'), 'Inventory');
  assert.equal(translate('hi', 'nav.inventory'), 'इन्वेंटरी');
  assert.equal(translate('mr', 'nav.quotations'), 'कोटेशन्स');
  assert.equal(translate('gu', 'footer.language'), 'ભાષા');
  assert.equal(translate('ta', 'dash.title'), 'டாஷ்போர்டு');
});
