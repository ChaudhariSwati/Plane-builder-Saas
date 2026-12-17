import {
  getCountries,
  getCountryCallingCode,
  isValidPhoneNumber,
  parsePhoneNumberFromString,
  type CountryCode,
} from 'libphonenumber-js';
import {
  DEFAULT_COUNTRY,
  getCitiesForLocation,
  getStatesForCountry,
  isValidIndiaCity,
  isValidIndiaDistrict,
  isValidIndiaState,
  lookupIndiaPincode,
  normalizeLocationToken,
} from './locations';
import {
  normalizeEmail,
  normalizeIndianMobile,
  validateEmail as validateSharedEmail,
  validatePincode as validateSharedPincode,
  validateText,
} from './validation';

export type LeadContactField =
  | 'customerName'
  | 'mobile'
  | 'alternateMobile'
  | 'email'
  | 'country'
  | 'state'
  | 'district'
  | 'city'
  | 'pincode';

export type LeadFieldErrors = Partial<Record<LeadContactField, string>>;

export interface LeadContactInput {
  customerName: string;
  country?: string;
  mobileCountry?: string;
  mobile: string;
  alternateCountry?: string;
  alternateMobile: string;
  email: string;
  address?: string;
  state: string;
  district: string;
  city: string;
  pincode: string;
}

const INDIA_MOBILE_RE = /^[6-9]\d{9}$/;

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

function isSupportedCountry(iso2: string): iso2 is CountryCode {
  return (getCountries() as readonly string[]).includes(iso2);
}

/** Validates digits-only phone number against country rules (India enforces 10 digits starting 6-9). */
export function validatePhoneNumber(
  value: string,
  countryIso2 = DEFAULT_COUNTRY,
  required = true,
): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return required ? 'Mobile number is required' : null;
  }
  const iso2 = (countryIso2 || DEFAULT_COUNTRY).trim().toUpperCase();
  if (!isSupportedCountry(iso2)) {
    return 'Select a valid country code';
  }
  if (iso2 === 'IN') {
    const normalized = normalizeIndianMobile(trimmed);
    if (!/^\d+$/.test(normalized)) {
      return 'Enter digits only';
    }
    if (!INDIA_MOBILE_RE.test(normalized)) {
      return 'India mobile must be 10 digits starting with 6-9';
    }
    if (!isValidPhoneNumber(normalized, 'IN')) {
      return 'Enter a valid India mobile number';
    }
    return null;
  }
  if (!/^\d+$/.test(trimmed)) {
    return 'Enter digits only';
  }
  if (!isValidPhoneNumber(trimmed, iso2)) {
    return `Enter a valid ${iso2} phone number`;
  }
  return null;
}

/** Parses stored legacy phone numbers (e.g. "+91 9876543210" or "9876543210") into country ISO2 + digits. */
export function parseLegacyPhone(
  rawValue: string,
  savedCountry?: string,
): { country: string; digits: string } {
  const raw = (rawValue || '').trim();
  const preferredCountry = (savedCountry || DEFAULT_COUNTRY).trim().toUpperCase();
  const validPreferred = isSupportedCountry(preferredCountry) ? preferredCountry : DEFAULT_COUNTRY;

  if (!raw) {
    return { country: validPreferred, digits: '' };
  }

  if (savedCountry && /^\d+$/.test(raw)) {
    return { country: validPreferred, digits: raw };
  }

  const parsed = parsePhoneNumberFromString(raw, validPreferred);
  if (parsed && parsed.country && parsed.nationalNumber) {
    return {
      country: parsed.country,
      digits: parsed.nationalNumber,
    };
  }

  const stripped = digitsOnly(raw);
  const cc = getCountryCallingCode(validPreferred);
  if (
    validPreferred === 'IN' &&
    stripped.length === 12 &&
    stripped.startsWith(cc) &&
    INDIA_MOBILE_RE.test(stripped.slice(cc.length))
  ) {
    return { country: 'IN', digits: stripped.slice(cc.length) };
  }

  return { country: validPreferred, digits: stripped };
}

export function validateEmailAddress(email: string): string | null {
  const res = validateSharedEmail(normalizeEmail(email), { required: false });
  return res.ok ? null : (res.error ?? 'Enter a valid email address');
}

export function validatePincode(
  pincode: string,
  countryIso2: string,
  state: string,
  district: string,
): string | null {
  const trimmed = pincode.trim();
  if (!trimmed) return null;

  const iso2 = (countryIso2 || DEFAULT_COUNTRY).trim().toUpperCase();
  if (iso2 !== 'IN') {
    if (!/^[A-Za-z0-9\s-]{3,12}$/.test(trimmed)) {
      return 'Enter a valid postal code (3-12 characters)';
    }
    return null;
  }

  const basePin = validateSharedPincode(trimmed, { required: false });
  if (!basePin.ok) {
    return 'Indian pincode must be 6 digits and cannot start with 0';
  }
  const info = lookupIndiaPincode(trimmed);
  if (!info) {
    return 'Enter a valid India Post pincode';
  }
  if (!state.trim() || !district.trim()) {
    return 'Select State and District to verify pincode';
  }
  if (
    normalizeLocationToken(info.state) !== normalizeLocationToken(state) ||
    normalizeLocationToken(info.district) !== normalizeLocationToken(district)
  ) {
    return `Pincode ${trimmed} belongs to ${info.district}, ${info.state} (does not match selected State/District)`;
  }
  return null;
}

/** Synchronous validation (complete for India and all format/phone rules; international location list checked in async pass). */
export function validateLeadContactSync(input: LeadContactInput): LeadFieldErrors {
  const errors: LeadFieldErrors = {};
  const country = (input.country || DEFAULT_COUNTRY).trim().toUpperCase();
  const mobileCountry = (input.mobileCountry || DEFAULT_COUNTRY).trim().toUpperCase();
  const alternateCountry = (input.alternateCountry || mobileCountry || DEFAULT_COUNTRY).trim().toUpperCase();

  const nameRes = validateText(input.customerName, 'Customer / business name', { required: true, maxLength: 120 });
  if (!nameRes.ok) {
    errors.customerName = nameRes.error;
  }

  const mobileErr = validatePhoneNumber(input.mobile, mobileCountry, true);
  if (mobileErr) errors.mobile = mobileErr;

  const altErr = validatePhoneNumber(input.alternateMobile, alternateCountry, false);
  if (altErr) errors.alternateMobile = altErr;

  const emailErr = validateEmailAddress(input.email);
  if (emailErr) errors.email = emailErr;

  const state = input.state.trim();
  const district = input.district.trim();
  const city = input.city.trim();

  if (country === 'IN') {
    if (!state) {
      errors.state = 'State is required';
    } else if (!isValidIndiaState(state)) {
      errors.state = 'Select a valid State from the list';
    }

    if (!district) {
      errors.district = 'District is required';
    } else if (state && isValidIndiaState(state) && !isValidIndiaDistrict(state, district)) {
      errors.district = 'Select a valid District for the chosen State';
    }

    if (!city) {
      errors.city = 'City is required';
    } else if (!isValidIndiaState(state) || !isValidIndiaDistrict(state, district) || !isValidIndiaCity(state, district, city)) {
      errors.city = 'Select a valid City for the chosen District';
    }
  } else {
    if (!city) {
      errors.city = 'City is required';
    }
  }

  const pinErr = validatePincode(input.pincode, country, state, district);
  if (pinErr) errors.pincode = pinErr;

  return errors;
}

/** Full validation (both frontend submit and backend storage boundary), verifying non-India states & cities too. */
export async function validateLeadContact(input: LeadContactInput): Promise<LeadFieldErrors> {
  const errors = validateLeadContactSync(input);
  const country = (input.country || DEFAULT_COUNTRY).trim().toUpperCase();

  if (country !== 'IN') {
    const state = input.state.trim();
    const city = input.city.trim();
    const states = await getStatesForCountry(country);
    if (states.length > 0) {
      if (!state) {
        errors.state = 'State is required';
      } else if (!states.includes(state)) {
        errors.state = 'Select a valid State from the list';
      } else {
        const cities = await getCitiesForLocation(country, state, input.district.trim());
        if (cities.length > 0 && city && !cities.includes(city)) {
          errors.city = 'Select a valid City for the chosen State';
        }
      }
    }
  }

  return errors;
}

export function formatLeadValidationErrors(errors: LeadFieldErrors): string {
  const first = Object.values(errors).find(Boolean);
  return first ?? 'Please fix invalid lead contact details';
}

export async function assertValidLeadContact(input: LeadContactInput): Promise<void> {
  const errors = await validateLeadContact(input);
  if (Object.keys(errors).length > 0) {
    throw new Error(formatLeadValidationErrors(errors));
  }
}
