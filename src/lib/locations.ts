import { getCountries, getCountryCallingCode, type CountryCode } from 'libphonenumber-js';
import { lookupPincode, type PincodeInfo } from 'india-post-pincode';
import { INDIA_LOCATIONS } from '../data/indiaLocations';

export const DEFAULT_COUNTRY = 'IN';
export const DEFAULT_INDIA_STATE = 'Uttar Pradesh';

export interface CountryOption {
  iso2: string;
  name: string;
  callingCode: string;
  flag: string;
}

export function getCountryFlag(iso2: string): string {
  const code = iso2.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return '';
  return String.fromCodePoint(127397 + code.charCodeAt(0), 127397 + code.charCodeAt(1));
}

let cachedCountries: CountryOption[] | null = null;

/** Returns all calling-code countries from libphonenumber-js with flags and English names. */
export function getCountryOptions(): CountryOption[] {
  if (cachedCountries) return cachedCountries;
  const displayNames =
    typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
      ? new Intl.DisplayNames(['en'], { type: 'region' })
      : null;

  const list: CountryOption[] = getCountries().map((iso2: CountryCode) => ({
    iso2,
    name: displayNames?.of(iso2) ?? iso2,
    callingCode: getCountryCallingCode(iso2),
    flag: getCountryFlag(iso2),
  }));

  list.sort((a, b) => {
    if (a.iso2 === DEFAULT_COUNTRY) return -1;
    if (b.iso2 === DEFAULT_COUNTRY) return 1;
    return a.name.localeCompare(b.name);
  });

  cachedCountries = list;
  return list;
}

export function getCountryByIso2(iso2: string): CountryOption | undefined {
  const upper = iso2.trim().toUpperCase();
  return getCountryOptions().find((c) => c.iso2 === upper);
}

/** Preloaded synchronous India states (36 states / UTs). */
export function getIndiaStates(): readonly string[] {
  return Object.keys(INDIA_LOCATIONS);
}

/** Preloaded synchronous districts for an Indian state. */
export function getIndiaDistricts(state: string): readonly string[] {
  const byDist = INDIA_LOCATIONS[state];
  return byDist ? Object.keys(byDist) : [];
}

/** Preloaded synchronous cities for an Indian state + district. */
export function getIndiaCities(state: string, district: string): readonly string[] {
  return INDIA_LOCATIONS[state]?.[district] ?? [];
}

export function normalizeLocationToken(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function isValidIndiaState(state: string): boolean {
  return Boolean(state && Object.prototype.hasOwnProperty.call(INDIA_LOCATIONS, state));
}

export function isValidIndiaDistrict(state: string, district: string): boolean {
  const byDist = INDIA_LOCATIONS[state];
  return Boolean(byDist && district && Object.prototype.hasOwnProperty.call(byDist, district));
}

export function isValidIndiaCity(state: string, district: string, city: string): boolean {
  const cities = INDIA_LOCATIONS[state]?.[district];
  return Boolean(cities && cities.includes(city));
}

export function lookupIndiaPincode(pincode: string): PincodeInfo | null {
  return lookupPincode(pincode);
}

/** Infers a matching Indian district from pincode or city when upgrading legacy leads. */
export function inferIndiaDistrict(state: string, city: string, pincode: string): string {
  const byDist = INDIA_LOCATIONS[state];
  if (!byDist) return '';
  if (pincode && /^[1-9]\d{5}$/.test(pincode.trim())) {
    const pinInfo = lookupIndiaPincode(pincode);
    if (pinInfo && normalizeLocationToken(pinInfo.state) === normalizeLocationToken(state)) {
      if (Object.prototype.hasOwnProperty.call(byDist, pinInfo.district)) {
        return pinInfo.district;
      }
    }
  }
  const cityToken = normalizeLocationToken(city);
  if (!cityToken) return '';
  for (const [dist, cities] of Object.entries(byDist)) {
    if (normalizeLocationToken(dist) === cityToken) return dist;
    if (cities.some((c) => normalizeLocationToken(c) === cityToken)) return dist;
  }
  return '';
}

/* ---------- International Location Lookups (lazy-loaded on non-IN country) ---------- */

const cscCountryIdCache = new Map<string, number>();
const cscStatesCache = new Map<string, Array<{ id: number; name: string }>>();
const cscCitiesCache = new Map<string, string[]>();

async function getCsc() {
  const mod = await import('@tansuasici/country-state-city');
  return mod.CountryStateCity;
}

async function resolveCscCountryId(iso2: string): Promise<number | null> {
  const upper = iso2.trim().toUpperCase();
  if (cscCountryIdCache.has(upper)) return cscCountryIdCache.get(upper)!;
  const csc = await getCsc();
  const countries = await csc.getAllCountries();
  if (!Array.isArray(countries)) return null;
  for (const c of countries) {
    cscCountryIdCache.set(c.iso2.toUpperCase(), c.id);
  }
  return cscCountryIdCache.get(upper) ?? null;
}

export async function getStatesForCountry(countryIso2: string): Promise<readonly string[]> {
  const upper = countryIso2.trim().toUpperCase();
  if (upper === DEFAULT_COUNTRY) return getIndiaStates();
  if (cscStatesCache.has(upper)) return cscStatesCache.get(upper)!.map((s) => s.name);

  const countryId = await resolveCscCountryId(upper);
  if (countryId == null) return [];
  const csc = await getCsc();
  const states = await csc.getStatesByCountryId(countryId);
  if (!Array.isArray(states)) return [];
  const mapped = states
    .map((s) => ({ id: s.id, name: s.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  cscStatesCache.set(upper, mapped);
  return mapped.map((s) => s.name);
}

export async function getDistrictsForState(countryIso2: string, state: string): Promise<readonly string[]> {
  const upper = countryIso2.trim().toUpperCase();
  if (upper === DEFAULT_COUNTRY) return getIndiaDistricts(state);
  return [];
}

export async function getCitiesForLocation(
  countryIso2: string,
  state: string,
  district: string,
): Promise<readonly string[]> {
  const upper = countryIso2.trim().toUpperCase();
  if (upper === DEFAULT_COUNTRY) {
    return getIndiaCities(state, district);
  }
  const cacheKey = `${upper}|${state}`;
  if (cscCitiesCache.has(cacheKey)) return cscCitiesCache.get(cacheKey)!;

  await getStatesForCountry(upper);
  const stateObj = cscStatesCache.get(upper)?.find((s) => s.name === state);
  if (!stateObj) return [];
  const csc = await getCsc();
  const cities = await csc.getCitiesByStateId(stateObj.id);
  if (!Array.isArray(cities)) return [];
  const names = Array.from(new Set(cities.map((c) => c.name))).sort((a, b) => a.localeCompare(b));
  cscCitiesCache.set(cacheKey, names);
  return names;
}
