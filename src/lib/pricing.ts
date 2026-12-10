import type { PriceListMeta, PriceRow, ProductAttrs, Quote, QuoteItem, SearchHit } from '../types';
import { catKey, round2 } from './format';

/** Filters a user can pick in the product finder. Empty / undefined = any. */
export interface Filters {
  brand?: string;
  category?: string;
  amps?: number;
  poles?: number;
  ka?: number;
  curve?: string;
  accType?: string;
}

interface Entry {
  key: string;
  text: string; // upper-case searchable text: code + description + brand + category
  attrs: ProductAttrs;
  hit: SearchHit;
}

/* ---------- natural-language query parsing ("mccb 100a 4p 36ka schneider") ---------- */

const CATEGORY_WORDS: [RegExp, string][] = [
  [/^mccbs?$/, 'MCCB'],
  [/^mcbs?$/, 'MCB'],
  [/^(rccb|rccbs|elcb|rcd)$/, 'RCCB'],
  [/^rcbos?$/, 'RCBO'],
  [/^acbs?$/, 'ACB'],
  [/^contactors?$/, 'Contactor'],
  [/^mpcbs?$/, 'MPCB'],
  [/^(olr|relay|overload)$/, 'Overload relay'],
  [/^isolators?$/, 'Isolator'],
  [/^(changeover|c\/o)$/, 'Changeover'],
  [/^(db|dbs)$/, 'Distribution board'],
  [/^fuses?$/, 'Fuse'],
];
const ACC_WORDS: [RegExp, string][] = [
  [/^spread/, 'Spreader'],
  [/^(handle|rotary|rom)$/, 'Rotary handle'],
  [/^(aux|auxiliary|alarm)$/, 'Aux / alarm contact'],
  [/^shunt$/, 'Shunt trip'],
  [/^(uv|uvr|undervoltage)$/, 'Undervoltage release'],
  [/^(lug|lugs|terminal|terminals)$/, 'Terminals / lugs'],
  [/^interlock/, 'Interlock'],
];
const BRAND_WORDS: [RegExp, string][] = [
  [/^(l&t|lt|lnt|lk|lauritz|knudsen)$/, 'L&T'],
  [/^abb$/, 'ABB'],
  [/^siemens$/, 'Siemens'],
  [/^(schneider|schnider|se)$/, 'Schneider'],
];
const POLE_WORDS: [RegExp, number][] = [
  [/^(1p|sp|1pole|1-pole)$/, 1],
  [/^(2p|dp|spn|1p\+n|2pole|2-pole)$/, 2],
  [/^(3p|tp|3pole|3-pole)$/, 3],
  [/^(4p|fp|tpn|3p\+n|4pole|4-pole)$/, 4],
];

export interface ParsedQuery {
  words: string[]; // plain words that must appear in code/description
  f: Filters;
}

export function parseQuery(q: string): ParsedQuery {
  const raw = q
    .toLowerCase()
    .replace(/(\d)\s+(a|amp|amps|ka|p|pole|poles)\b/g, '$1$2') // "100 a" -> "100a"
    .replace(/\b([bcdk])[\s-]?curve\b/g, 'curve:$1')
    .replace(/\bcurve[\s-]?([bcdk])\b/g, 'curve:$1')
    .split(/[\s,]+/)
    .filter(Boolean);
  const f: Filters = {};
  const words: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const w = raw[i];
    let m: RegExpMatchArray | null;
    if ((m = w.match(/^curve:([bcdk])$/))) { f.curve = m[1].toUpperCase(); continue; }
    if ((m = w.match(/^(\d+(?:\.\d+)?)ka$/))) { f.ka = Number(m[1]); continue; }
    if ((m = w.match(/^(\d+(?:\.\d+)?)(a|amp|amps)$/))) { f.amps = Number(m[1]); continue; }
    if ((m = w.match(/^([1-4])(pole|poles)$/))) { f.poles = Number(m[1]); continue; }
    if (w === 'pole' || w === 'poles') continue;
    const pole = POLE_WORDS.find(([re]) => re.test(w));
    if (pole) { f.poles = pole[1]; continue; }
    const cat = CATEGORY_WORDS.find(([re]) => re.test(w));
    if (cat) { f.category = cat[1]; continue; }
    const acc = ACC_WORDS.find(([re]) => re.test(w));
    if (acc) { f.accType = acc[1]; continue; }
    const brand = BRAND_WORDS.find(([re]) => re.test(w));
    if (brand) { f.brand = brand[1]; continue; }
    if (['for', 'with', 'of', 'and', 'the', 'curve', 'amp', 'amps'].includes(w)) continue;
    words.push(w.toUpperCase());
  }
  if (f.accType && !f.category) f.category = 'MCCB Accessory';
  return { words, f };
}

/** Brand filter value matches a list's brand name ("L&T" matches "L&T (Lauritz Knudsen)"). */
const brandMatches = (listBrand: string, want: string) =>
  listBrand.toUpperCase().startsWith(want.toUpperCase()) || listBrand.toUpperCase().includes(want.toUpperCase());

export function matchesFilters(attrs: ProductAttrs, brand: string, f: Filters): boolean {
  if (f.brand && !brandMatches(brand, f.brand)) return false;
  if (f.category && attrs.c !== f.category) return false;
  if (f.amps != null && attrs.a !== f.amps) return false;
  if (f.poles != null && attrs.p !== f.poles) return false;
  if (f.ka != null && attrs.k !== f.ka) return false;
  if (f.curve && attrs.cv !== f.curve) return false;
  if (f.accType && attrs.t !== f.accType) return false;
  return true;
}

/** Fast lookup and search across every enabled price list. */
export class PriceIndex {
  private map = new Map<string, SearchHit[]>();
  private entries: Entry[] = [];
  /** Codes with □ placeholders (coil voltage etc.) matched by pattern. */
  private patterns: { re: RegExp; hits: SearchHit[] }[] = [];

  constructor(lists: { meta: PriceListMeta; rows: PriceRow[] }[]) {
    for (const { meta, rows } of lists) {
      if (!meta.enabled) continue;
      for (const row of rows) {
        const key = catKey(row[0]);
        if (!key) continue;
        const hit: SearchHit = { row, list: meta, suffix: '' };
        const arr = this.map.get(key);
        if (arr) arr.push(hit);
        else this.map.set(key, [hit]);
        const attrs = row[3] ?? {};
        this.entries.push({
          key,
          text: `${key} ${row[1]} ${meta.brand} ${attrs.c ?? ''} ${attrs.t ?? ''} ${(attrs.f ?? []).join(' ')}`.toUpperCase(),
          attrs,
          hit,
        });
        if (key.includes('□')) {
          const re = new RegExp('^' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/□/g, '[A-Z0-9]') + '$');
          this.patterns.push({ re, hits: [hit] });
        }
      }
    }
  }

  get size() {
    return this.map.size;
  }

  /**
   * Exact match first. Then □ patterns, then the longest known base number that the
   * typed code starts with (e.g. CS97009B000 -> CS97009 with suffix B000).
   */
  find(input: string): SearchHit[] {
    const k = catKey(input);
    if (!k) return [];
    const exact = this.map.get(k);
    if (exact) return exact;
    for (const p of this.patterns) if (p.re.test(k)) return p.hits;
    for (let n = k.length - 1; n >= 5; n--) {
      const base = this.map.get(k.slice(0, n));
      if (base) return base.map((h) => ({ ...h, suffix: k.slice(n) }));
    }
    return [];
  }

  /**
   * Search by Cat No. or by words / specs ("mccb 100a 4p 36ka", "rccb 63a", "spreader cvs")
   * plus explicit filters. Returns best matches first.
   */
  search(query: string, filters: Filters = {}, limit = 50): SearchHit[] {
    const { words, f } = parseQuery(query);
    const all: Filters = { ...f, ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && v !== '')) };
    const k = catKey(query);
    const scored: { h: SearchHit; s: number }[] = [];
    const hasCriteria = words.length > 0 || Object.values(all).some((v) => v !== undefined && v !== '');
    if (!hasCriteria) return [];

    // Cat No. typed: exact / pattern hits first.
    if (k.length >= 3 && /\d/.test(k)) {
      for (const h of this.find(query)) scored.push({ h, s: 1000 });
    }
    for (const e of this.entries) {
      if (!matchesFilters(e.attrs, e.hit.list.brand, all)) continue;
      let s = 10;
      if (words.length) {
        let ok = true;
        for (const w of words) {
          if (e.key.startsWith(w)) s += 60;
          else if (e.key.includes(w)) s += 30;
          else if (e.text.includes(w)) s += 10;
          else {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
      }
      if (e.key === k) s += 500;
      scored.push({ h: e.hit, s });
    }
    const seen = new Set<SearchHit>();
    return scored
      .sort((a, b) => b.s - a.s || (a.h.row[3]?.a ?? 0) - (b.h.row[3]?.a ?? 0) || a.h.row[2] - b.h.row[2])
      .filter(({ h }) => (seen.has(h) ? false : (seen.add(h), true)))
      .slice(0, limit)
      .map(({ h }) => h);
  }

  /** Short suggestions for the search box. */
  suggest(input: string, limit = 8): SearchHit[] {
    if (input.trim().length < 2) return [];
    return this.search(input, {}, limit);
  }

  /** Distinct filter values available for the current query + filters (for the dropdowns). */
  facets(query: string, filters: Filters) {
    const { words, f } = parseQuery(query);
    const base: Filters = { ...f, ...filters };
    const out = {
      brand: new Map<string, number>(),
      category: new Map<string, number>(),
      amps: new Map<number, number>(),
      poles: new Map<number, number>(),
      ka: new Map<number, number>(),
      curve: new Map<string, number>(),
      accType: new Map<string, number>(),
    };
    const inc = <T,>(m: Map<T, number>, v: T | undefined) => v != null && m.set(v, (m.get(v) ?? 0) + 1);
    const brandOf = (b: string) => BRAND_WORDS.map(([, n]) => n).find((n) => brandMatches(b, n)) ?? b;
    for (const e of this.entries) {
      if (words.length && !words.every((w) => e.text.includes(w))) continue;
      const a = e.attrs;
      const b = e.hit.list.brand;
      // each facet ignores its own filter so the user can switch value
      if (matchesFilters(a, b, { ...base, brand: undefined })) inc(out.brand, brandOf(b));
      if (matchesFilters(a, b, { ...base, category: undefined, accType: undefined })) inc(out.category, a.c);
      if (matchesFilters(a, b, { ...base, amps: undefined })) inc(out.amps, a.a);
      if (matchesFilters(a, b, { ...base, poles: undefined })) inc(out.poles, a.p);
      if (matchesFilters(a, b, { ...base, ka: undefined })) inc(out.ka, a.k);
      if (matchesFilters(a, b, { ...base, curve: undefined })) inc(out.curve, a.cv);
      if (matchesFilters(a, b, { ...base, accType: undefined })) inc(out.accType, a.t);
    }
    return out;
  }

  /**
   * Accessories that fit a breaker: same price list, category "MCCB Accessory",
   * sharing a frame (XT1, 3VA10, CVS100…) and, when both are known, the same poles.
   */
  accessoriesFor(item: { cat: string; listId: string }): { frame: string[]; poles?: number; groups: [string, SearchHit[]][] } | null {
    const hits = this.find(item.cat).filter((h) => h.list.id === item.listId);
    const h = hits[0];
    const a = h?.row[3];
    if (!h || !a || (a.c !== 'MCCB' && a.c !== 'ACB')) return null;
    const frames = (a.f ?? []).map((x) => x.toUpperCase());
    const fam = (x: string) => x.replace(/-?\d*$/, '').replace(/^(CVS|NSX|EZC|DU|DN)\d+$/, '$1'); // "CVS100" -> "CVS"
    const list: SearchHit[] = [];
    for (const e of this.entries) {
      if (e.hit.list.id !== h.list.id || e.attrs.c !== 'MCCB Accessory') continue;
      const ef = (e.attrs.f ?? []).map((x) => x.toUpperCase());
      if (frames.length && ef.length && !ef.some((x) => frames.includes(x) || frames.some((y) => fam(y) === fam(x) && /^(CVS|NSX|EZC)/.test(x)))) continue;
      if (frames.length && !ef.length) {
        // no frame on the accessory: keep it only when its description names the breaker's series
        const series = frames.map((y) => fam(y).replace(/\d+$/, ''));
        if (!series.some((s) => s && e.text.includes(s))) continue;
      }
      if (a.p && e.attrs.p && e.attrs.p !== a.p) continue;
      list.push(e.hit);
    }
    const groups = new Map<string, SearchHit[]>();
    for (const x of list) {
      const t = x.row[3]?.t ?? 'Other accessory';
      if (!groups.has(t)) groups.set(t, []);
      groups.get(t)!.push(x);
    }
    const order = ['Spreader', 'Rotary handle', 'Aux / alarm contact', 'Shunt trip', 'Undervoltage release', 'Terminals / lugs', 'Phase barrier', 'Interlock', 'Motor operator', 'Plug-in / draw-out', 'Earth fault / ELR', 'Cover / shroud', 'Other accessory'];
    return {
      frame: frames,
      poles: a.p,
      groups: [...groups.entries()].sort((x, y) => order.indexOf(x[0]) - order.indexOf(y[0])),
    };
  }
}

export function lineTotals(it: QuoteItem) {
  const netRate = round2(it.mrp * (1 - it.disc / 100));
  const amount = round2(netRate * it.qty);
  const mrpTotal = round2(it.mrp * it.qty);
  return { netRate, amount, mrpTotal };
}

export function quoteTotals(q: Quote) {
  let mrpTotal = 0;
  let net = 0;
  for (const it of q.items) {
    const t = lineTotals(it);
    mrpTotal += t.mrpTotal;
    net += t.amount;
  }
  mrpTotal = round2(mrpTotal);
  net = round2(net);
  const discount = round2(mrpTotal - net);
  const gst = round2((net * q.gstRate) / 100);
  return { mrpTotal, discount, net, gst, grand: round2(net + gst) };
}
