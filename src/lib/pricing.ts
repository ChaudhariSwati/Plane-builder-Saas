import type { PriceListMeta, PriceRow, ProductAttrs, Quote, QuoteItem, QuoteTaxType, SearchHit } from '../types';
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
  keyCompact: string;
  normText: string;
  spacedNorm: string;
  compact: string;
  tokens: string[];
  tokenSet: Set<string>;
  alphaTokens: string[];
  brandGroup: string;
  attrs: ProductAttrs;
  hit: SearchHit;
}

export interface SearchResult {
  hits: SearchHit[];
  isFuzzy: boolean;
}

/* ---------- shared text normalisation (query & product text alike) ---------- */

const UNIT_NORM_RE = /(\d+(?:\.\d+)?)\s*(amps?|a|ka|poles?|p|ma|volts?|v|kw|kva|hz|mm)\b/gi;
const UNIT_MAP: Record<string, string> = {
  amp: 'a',
  amps: 'a',
  pole: 'p',
  poles: 'p',
  volt: 'v',
  volts: 'v',
};

/** Normalises case, units ("100 amps" -> "100a"), hyphens, and punctuation. */
export function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .replace(UNIT_NORM_RE, (_, n: string, u: string) => `${n}${UNIT_MAP[u.toLowerCase()] ?? u.toLowerCase()}`)
    .replace(/\bchange[\s-]+over\b/g, 'changeover')
    .replace(/\bpush[\s-]+buttons?\b/g, 'pushbutton')
    .replace(/\bbus[\s-]+bars?\b/g, 'busbar')
    .replace(/\bearth[\s-]+leakage\b/g, 'earthleakage')
    .replace(/\bunder[\s-]+voltage\b/g, 'undervoltage')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Light singularisation shared by query words and indexed product words. */
export function singularizeWord(w: string): string {
  if (w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y';
  if (/(ches|shes|xes|zes|ses)$/.test(w) && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('s') && !/(ss|us|is|as|sys)$/.test(w)) return w.slice(0, -1);
  return w;
}

function tokenizeNormalized(norm: string): { tokens: string[]; tokenSet: Set<string>; alphaTokens: string[] } {
  const raw = norm ? norm.split(' ') : [];
  const tokens: string[] = [];
  const tokenSet = new Set<string>();
  const alphaSet = new Set<string>();

  for (let i = 0; i < raw.length; i++) {
    const w = raw[i];
    if (!w) continue;
    const s = singularizeWord(w);
    tokens.push(w);
    tokenSet.add(w);
    if (s !== w) {
      tokens.push(s);
      tokenSet.add(s);
    }
    if (!/\d/.test(w) && w.length >= 3) {
      alphaSet.add(w);
      alphaSet.add(s);
    }
    // Index adjacent alpha bigrams so spaced compounds match joined ones ("change over" <-> "changeover").
    if (i + 1 < raw.length && !/\d/.test(w) && !/\d/.test(raw[i + 1])) {
      const joined = w + raw[i + 1];
      const joinedS = singularizeWord(joined);
      tokenSet.add(joined);
      tokenSet.add(joinedS);
      alphaSet.add(joinedS);
    }
  }
  return { tokens, tokenSet, alphaTokens: [...alphaSet] };
}

/**
 * Restricted Damerau-Levenshtein (adjacent transpositions count as 1 edit).
 * Aborts early once distance cannot stay within `maxEdits`.
 */
export function editDistance(a: string, b: string, maxEdits: number): number {
  const m = a.length;
  const n = b.length;
  if (a === b) return 0;
  if (Math.abs(m - n) > maxEdits) return maxEdits + 1;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    let rowMin = maxEdits + 1;
    const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ai === b.charCodeAt(j - 1) ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxEdits) return maxEdits + 1;
  }
  return dp[m][n];
}

function maxFuzzyEdits(word: string): number {
  if (/\d/.test(word) || word.length < 4) return 0;
  return word.length >= 8 ? 2 : 1;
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
  [/^(olr|relay|relays|overload)$/, 'Overload relay'],
  [/^isolators?$/, 'Isolator'],
  [/^(changeover|changeovers|c\/o)$/, 'Changeover'],
  [/^(db|dbs)$/, 'Distribution board'],
  [/^fuses?$/, 'Fuse'],
];
const ACC_WORDS: [RegExp, string][] = [
  [/^spread/, 'Spreader'],
  [/^(handle|handles|rotary|rom)$/, 'Rotary handle'],
  [/^(aux|auxiliary|alarm)$/, 'Aux / alarm contact'],
  [/^shunts?$/, 'Shunt trip'],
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

const CATEGORY_SYNONYMS: Record<string, string[]> = {
  'Overload relay': ['olr', 'overload', 'relay'],
  RCCB: ['rccb', 'elcb', 'rcd'],
  Changeover: ['changeover', 'co'],
  'Distribution board': ['db', 'distribution', 'board'],
  'Rotary handle': ['rotary', 'handle', 'rom'],
  'Undervoltage release': ['uv', 'uvr', 'undervoltage'],
};

export interface ParsedQuery {
  words: string[]; // plain words to match in code/description
  softTerms: string[]; // query terms inferred as category/accessory hints (boost, do not exclude)
  f: Filters;
}

export function parseQuery(q: string): ParsedQuery {
  const pre = q
    .toLowerCase()
    .replace(UNIT_NORM_RE, (_, n: string, u: string) => `${n}${UNIT_MAP[u.toLowerCase()] ?? u.toLowerCase()}`)
    .replace(/\bchange[\s-]+over\b/g, 'changeover')
    .replace(/\bpush[\s-]+buttons?\b/g, 'pushbutton')
    .replace(/\bbus[\s-]+bars?\b/g, 'busbar')
    .replace(/\bearth[\s-]+leakage\b/g, 'earthleakage')
    .replace(/\bunder[\s-]+voltage\b/g, 'undervoltage')
    .replace(/\b([bcdk])[\s-]?curve\b/g, 'curve:$1')
    .replace(/\bcurve[\s-]?([bcdk])\b/g, 'curve:$1');

  const raw = pre.split(/[\s,]+/).filter(Boolean);
  const f: Filters = {};
  const words: string[] = [];
  const softTerms: string[] = [];

  for (let i = 0; i < raw.length; i++) {
    const w = raw[i];
    let m: RegExpMatchArray | null;
    if ((m = w.match(/^curve:([bcdk])$/))) { f.curve = m[1].toUpperCase(); continue; }
    if ((m = w.match(/^(\d+(?:\.\d+)?)ka$/))) { f.ka = Number(m[1]); continue; }
    if ((m = w.match(/^(\d+(?:\.\d+)?)(a|amp|amps)$/))) { f.amps = Number(m[1]); continue; }
    if ((m = w.match(/^([1-4])(p|pole|poles)$/))) { f.poles = Number(m[1]); continue; }
    if (w === 'pole' || w === 'poles') continue;
    const pole = POLE_WORDS.find(([re]) => re.test(w));
    if (pole) { f.poles = pole[1]; continue; }
    const cat = CATEGORY_WORDS.find(([re]) => re.test(w));
    if (cat) {
      f.category = cat[1];
      const norm = singularizeWord(w.replace(/[^a-z0-9]/g, ''));
      if (norm) softTerms.push(norm);
      continue;
    }
    const acc = ACC_WORDS.find(([re]) => re.test(w));
    if (acc) {
      f.accType = acc[1];
      const norm = singularizeWord(w.replace(/[^a-z0-9]/g, ''));
      if (norm) softTerms.push(norm);
      continue;
    }
    const brand = BRAND_WORDS.find(([re]) => re.test(w));
    if (brand) { f.brand = brand[1]; continue; }
    if (['for', 'with', 'of', 'and', 'the', 'curve', 'amp', 'amps'].includes(w)) continue;
    words.push(w.toUpperCase());
  }
  if (f.accType && !f.category) f.category = 'MCCB Accessory';
  return { words, softTerms, f };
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
  /** Unique alphabetical tokens grouped by length for sub-millisecond fuzzy lookup. */
  private vocabByLen = new Map<number, string[]>();
  /** Unique alphabetical tokens for fast prefix/substring pre-check. */
  private alphaVocab: string[] = [];
  private lastTermCache: { key: string; val: ReturnType<PriceIndex['computeQueryTerms']> } | null = null;

  constructor(lists: { meta: PriceListMeta; rows: PriceRow[] }[]) {
    const vocabSet = new Set<string>();
    const brandGroups = BRAND_WORDS.map(([, n]) => n);
    for (const { meta, rows } of lists) {
      if (!meta.enabled) continue;
      const brandGroup = brandGroups.find((n) => brandMatches(meta.brand, n)) ?? meta.brand;
      for (const row of rows) {
        const key = catKey(row[0]);
        if (!key) continue;
        const hit: SearchHit = { row, list: meta, suffix: '' };
        const arr = this.map.get(key);
        if (arr) arr.push(hit);
        else this.map.set(key, [hit]);
        const attrs = row[3] ?? {};
        const catSyns = attrs.c ? (CATEGORY_SYNONYMS[attrs.c] ?? []).join(' ') : '';
        const accSyns = attrs.t ? (CATEGORY_SYNONYMS[attrs.t] ?? []).join(' ') : '';
        const rawText = `${key} ${row[1]} ${meta.brand} ${attrs.c ?? ''} ${attrs.t ?? ''} ${catSyns} ${accSyns} ${(attrs.f ?? []).join(' ')}`;
        const normText = normalizeText(rawText);
        const { tokens, tokenSet, alphaTokens } = tokenizeNormalized(normText);
        for (const t of alphaTokens) vocabSet.add(t);

        this.entries.push({
          key,
          keyCompact: key.replace(/[^A-Z0-9]/g, ''),
          normText,
          spacedNorm: ' ' + normText,
          compact: normText.replace(/\s+/g, ''),
          tokens,
          tokenSet,
          alphaTokens,
          brandGroup,
          attrs,
          hit,
        });
        if (key.includes('□')) {
          const re = new RegExp('^' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/□/g, '[A-Z0-9]') + '$');
          this.patterns.push({ re, hits: [hit] });
        }
      }
    }
    this.alphaVocab = [...vocabSet];
    for (const w of vocabSet) {
      const len = w.length;
      const bucket = this.vocabByLen.get(len);
      if (bucket) bucket.push(w);
      else this.vocabByLen.set(len, [w]);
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

  private buildFuzzyMap(term: string): Map<string, number> {
    const out = new Map<string, number>();
    const maxEdits = maxFuzzyEdits(term);
    if (maxEdits <= 0) return out;
    const minLen = Math.max(3, term.length - maxEdits);
    const maxLen = term.length + maxEdits;
    for (let len = minLen; len <= maxLen; len++) {
      const bucket = this.vocabByLen.get(len);
      if (!bucket) continue;
      for (const cand of bucket) {
        const d = editDistance(term, cand, maxEdits);
        if (d > 0 && d <= maxEdits) out.set(cand, d);
      }
    }
    return out;
  }

  private prepareQueryTerms(query: string, filters: Filters) {
    const cacheKey = `${query}\0${filters.brand ?? ''}\0${filters.category ?? ''}\0${filters.amps ?? ''}\0${filters.poles ?? ''}\0${filters.ka ?? ''}\0${filters.curve ?? ''}\0${filters.accType ?? ''}`;
    if (this.lastTermCache?.key === cacheKey) return this.lastTermCache.val;
    const val = this.computeQueryTerms(query, filters);
    this.lastTermCache = { key: cacheKey, val };
    return val;
  }

  private computeQueryTerms(query: string, filters: Filters) {
    const { words, softTerms, f } = parseQuery(query);
    const cleanDropdown: Filters = Object.fromEntries(
      Object.entries(filters).filter(([, v]) => v !== undefined && v !== ''),
    );
    // Strict filters: explicit dropdowns + parsed specs/brand (NOT inferred category/accType).
    const strict: Filters = {
      brand: cleanDropdown.brand ?? f.brand,
      category: cleanDropdown.category,
      accType: cleanDropdown.accType,
      amps: cleanDropdown.amps ?? f.amps,
      poles: cleanDropdown.poles ?? f.poles,
      ka: cleanDropdown.ka ?? f.ka,
      curve: cleanDropdown.curve ?? f.curve,
    };

    const rawTerms = [...softTerms, ...words.map((w) => w.toLowerCase())];
    const terms: {
      rawUpper: string;
      rawCompact: string;
      norm: string;
      sing: string;
      prefixNorm: string;
      prefixSing: string;
      canExactKey: boolean;
      canPrefixKey: boolean;
      canWordPrefix: boolean;
      canSubstring: boolean;
      fuzzyList: [string, number][];
    }[] = [];
    for (const t of rawTerms) {
      const rawUpper = t.toUpperCase();
      const rawCompact = rawUpper.replace(/[^A-Z0-9]/g, '');
      const norm = normalizeText(t).replace(/\s+/g, '');
      if (!norm) continue;
      const sing = singularizeWord(norm);
      const isCodeLike = /\d/.test(norm);
      let canWordPrefix = isCodeLike || norm.length < 3;
      let canSubstring = isCodeLike || norm.length < 3;
      if (!canWordPrefix) {
        for (let i = 0; i < this.alphaVocab.length; i++) {
          const tok = this.alphaVocab[i];
          if (!canWordPrefix && (tok.startsWith(norm) || (sing !== norm && tok.startsWith(sing)))) {
            canWordPrefix = true;
            canSubstring = true;
            break;
          }
          if (!canSubstring && tok.includes(norm)) {
            canSubstring = true;
          }
        }
      }
      const canExactKey = this.map.has(rawUpper);
      const canPrefixKey = canExactKey || canWordPrefix || isCodeLike;
      const fuzzyMap = isCodeLike ? new Map<string, number>() : this.buildFuzzyMap(sing);
      terms.push({
        rawUpper,
        rawCompact,
        norm,
        sing,
        prefixNorm: ' ' + norm,
        prefixSing: ' ' + sing,
        canExactKey,
        canPrefixKey,
        canWordPrefix,
        canSubstring,
        fuzzyList: [...fuzzyMap.entries()].sort((a, b) => a[1] - b[1]),
      });
    }

    return { strict, softCat: cleanDropdown.category ? undefined : f.category, softAcc: cleanDropdown.accType ? undefined : f.accType, terms };
  }

  private scoreEntry(
    e: Entry,
    terms: ReturnType<PriceIndex['prepareQueryTerms']>['terms'],
    queryKey: string,
    softCat?: string,
    softAcc?: string,
  ): { score: number; usedFuzzy: boolean } | null {
    if (terms.length === 0) {
      let s = 100;
      if (softCat && e.attrs.c === softCat) s += 30;
      if (softAcc && e.attrs.t === softAcc) s += 20;
      return { score: s, usedFuzzy: false };
    }

    let score = 0;
    let usedFuzzy = false;

    for (const term of terms) {
      const rawCode = term.rawUpper;
      const rawCompact = term.rawCompact;

      // 1. Exact Cat No.
      if (
        (term.canExactKey && (e.key === rawCode || (rawCompact && e.keyCompact === rawCompact))) ||
        (terms.length === 1 && queryKey && e.key === queryKey)
      ) {
        score += 10000;
        continue;
      }
      // 2. Cat No. prefix
      if (term.canPrefixKey && (e.key.startsWith(rawCode) || (rawCompact && e.keyCompact.startsWith(rawCompact)))) {
        score += 5000;
        continue;
      }
      // 3. Whole word (normalised & singularised)
      if (e.tokenSet.has(term.norm) || (term.sing !== term.norm && e.tokenSet.has(term.sing))) {
        score += 1000;
        continue;
      }
      // 4. Word prefix
      if (
        term.canWordPrefix &&
        (e.spacedNorm.includes(term.prefixNorm) || (term.sing !== term.norm && e.spacedNorm.includes(term.prefixSing)))
      ) {
        score += 500;
        continue;
      }
      // 5. Substring (in Cat No. or normalised/compact text)
      if (term.canSubstring && (e.key.includes(rawCode) || e.normText.includes(term.norm) || e.compact.includes(term.norm))) {
        score += 200;
        continue;
      }
      // 6. Fuzzy (never for numbers or Cat Nos)
      if (term.fuzzyList.length > 0) {
        let bestDist = 99;
        for (let i = 0; i < term.fuzzyList.length; i++) {
          const [cand, dist] = term.fuzzyList[i];
          if (e.tokenSet.has(cand)) {
            bestDist = dist;
            break;
          }
        }
        if (bestDist <= 2) {
          usedFuzzy = true;
          score += bestDist === 1 ? 60 : 30;
          continue;
        }
      }
      return null;
    }

    if (softCat && e.attrs.c === softCat) score += 30;
    if (softAcc && e.attrs.t === softAcc) score += 20;
    return { score, usedFuzzy };
  }

  /** Search returning matched hits and whether fuzzy fallback ("Closest matches") was used. */
  searchDetails(query: string, filters: Filters = {}, limit = 50): SearchResult {
    const { strict, softCat, softAcc, terms } = this.prepareQueryTerms(query, filters);
    const hasCriteria =
      terms.length > 0 ||
      softCat !== undefined ||
      softAcc !== undefined ||
      Object.values(strict).some((v) => v !== undefined && v !== '');
    if (!hasCriteria) return { hits: [], isFuzzy: false };

    const k = catKey(query);
    const fullScored: { h: SearchHit; s: number }[] = [];
    const fuzzyScored: { h: SearchHit; s: number }[] = [];

    // Cat No. typed: exact / wildcard / suffix hits first.
    if (k.length >= 3 && /\d/.test(k)) {
      for (const h of this.find(query)) {
        if (matchesFilters(h.row[3] ?? {}, h.list.brand, strict)) {
          fullScored.push({ h, s: 20000 });
        }
      }
    }

    for (const e of this.entries) {
      if (!matchesFilters(e.attrs, e.hit.list.brand, strict)) continue;
      const res = this.scoreEntry(e, terms, k, softCat, softAcc);
      if (!res) continue;
      if (res.usedFuzzy) fuzzyScored.push({ h: e.hit, s: res.score });
      else fullScored.push({ h: e.hit, s: res.score });
    }

    const isFuzzy = fullScored.length === 0 && fuzzyScored.length > 0;
    const pool = fullScored.length > 0 ? fullScored : fuzzyScored;
    const cmp = (a: { h: SearchHit; s: number }, b: { h: SearchHit; s: number }) =>
      b.s - a.s || (a.h.row[3]?.a ?? 0) - (b.h.row[3]?.a ?? 0) || a.h.row[2] - b.h.row[2];

    let ordered = pool;
    if (pool.length > limit * 4) {
      // Bucket by score descending so we only sort the top buckets covering `limit` unique items.
      const byScore = new Map<number, { h: SearchHit; s: number }[]>();
      for (let i = 0; i < pool.length; i++) {
        const item = pool[i];
        const b = byScore.get(item.s);
        if (b) b.push(item);
        else byScore.set(item.s, [item]);
      }
      const scores = [...byScore.keys()].sort((a, b) => b - a);
      const top: { h: SearchHit; s: number }[] = [];
      for (const sc of scores) {
        const b = byScore.get(sc)!;
        top.push(...b);
        if (top.length >= limit * 2) break;
      }
      ordered = top;
    }

    const seen = new Set<SearchHit>();
    const hits: SearchHit[] = [];
    ordered.sort(cmp);
    for (let i = 0; i < ordered.length && hits.length < limit; i++) {
      const h = ordered[i].h;
      if (!seen.has(h)) {
        seen.add(h);
        hits.push(h);
      }
    }

    return { hits, isFuzzy };
  }

  /**
   * Search by Cat No. or by words / specs ("mccb 100a 4p 36ka", "rccb 63a", "spreader cvs")
   * plus explicit filters. Returns best matches first.
   */
  search(query: string, filters: Filters = {}, limit = 50): SearchHit[] {
    return this.searchDetails(query, filters, limit).hits;
  }

  /** Short suggestions for the search box, including whether fuzzy fallback was used. */
  suggestDetails(input: string, limit = 8): SearchResult {
    if (input.trim().length < 2) return { hits: [], isFuzzy: false };
    return this.searchDetails(input, {}, limit);
  }

  /** Short suggestions for the search box. */
  suggest(input: string, limit = 8): SearchHit[] {
    return this.suggestDetails(input, limit).hits;
  }

  /** Distinct filter values available for the current query + filters (uses the same matching as search()). */
  facets(query: string, filters: Filters) {
    const { strict, terms } = this.prepareQueryTerms(query, filters);
    const queryKey = catKey(query);
    const makeMaps = () => ({
      brand: new Map<string, number>(),
      category: new Map<string, number>(),
      amps: new Map<number, number>(),
      poles: new Map<number, number>(),
      ka: new Map<number, number>(),
      curve: new Map<string, number>(),
      accType: new Map<string, number>(),
    });
    const fullOut = makeMaps();
    const fuzzyOut = makeMaps();
    let hasFull = false;

    const inc = <T,>(m: Map<T, number>, v: T | undefined) => v != null && m.set(v, (m.get(v) ?? 0) + 1);

    const addFacets = (out: ReturnType<typeof makeMaps>, e: Entry) => {
      const a = e.attrs;
      const bOk = !strict.brand || brandMatches(e.hit.list.brand, strict.brand);
      const cOk = !strict.category || a.c === strict.category;
      const aOk = strict.amps == null || a.a === strict.amps;
      const pOk = strict.poles == null || a.p === strict.poles;
      const kOk = strict.ka == null || a.k === strict.ka;
      const cvOk = !strict.curve || a.cv === strict.curve;
      const accOk = !strict.accType || a.t === strict.accType;

      if (cOk && aOk && pOk && kOk && cvOk && accOk) inc(out.brand, e.brandGroup);
      if (bOk && aOk && pOk && kOk && cvOk) inc(out.category, a.c);
      if (bOk && cOk && pOk && kOk && cvOk && accOk) inc(out.amps, a.a);
      if (bOk && cOk && aOk && kOk && cvOk && accOk) inc(out.poles, a.p);
      if (bOk && cOk && aOk && pOk && cvOk && accOk) inc(out.ka, a.k);
      if (bOk && cOk && aOk && pOk && kOk && accOk) inc(out.curve, a.cv);
      if (bOk && cOk && aOk && pOk && kOk && cvOk) inc(out.accType, a.t);
    };

    for (const e of this.entries) {
      const res = this.scoreEntry(e, terms, queryKey);
      if (!res) continue;
      if (res.usedFuzzy) {
        if (!hasFull) addFacets(fuzzyOut, e);
      } else {
        hasFull = true;
        addFacets(fullOut, e);
      }
    }
    return hasFull ? fullOut : fuzzyOut;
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
        if (!series.some((s) => s && e.normText.includes(s.toLowerCase()))) continue;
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
  if (it.kind === 'section') {
    return { netRate: 0, amount: 0, mrpTotal: 0 };
  }
  const netRate = round2(it.mrp * (1 - it.disc / 100));
  const amount = round2(netRate * it.qty);
  const mrpTotal = round2(it.mrp * it.qty);
  return { netRate, amount, mrpTotal };
}

/** Appends missing rating (A), poles (P), and breaking capacity (kA) to a catalogue description. */
export function formatCatalogueDescription(
  desc: string,
  attrs?: ProductAttrs,
  suffix?: string,
): string {
  const base = desc.trim();
  const specs: string[] = [];
  if (attrs?.a != null && !new RegExp(`\\b${attrs.a}\\s*(a|amp|amps)\\b`, 'i').test(base)) {
    specs.push(`${attrs.a}A`);
  }
  if (
    attrs?.p != null &&
    !new RegExp(`\\b${attrs.p}\\s*(p|pole|poles)\\b`, 'i').test(base)
  ) {
    specs.push(`${attrs.p}P`);
  }
  if (attrs?.k != null && !new RegExp(`\\b${attrs.k}\\s*ka\\b`, 'i').test(base)) {
    specs.push(`${attrs.k}kA`);
  }
  const parts = [base];
  if (specs.length) parts.push(`(${specs.join(', ')})`);
  if (suffix) parts.push(`(suffix ${suffix})`);
  return parts.filter(Boolean).join(' ');
}

const VALID_GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Returns the 2-digit GST state code when GSTIN is a valid 15-character GSTIN. */
export function getGstinStateCode(gstin?: string): string | null {
  const upper = (gstin ?? '').trim().toUpperCase();
  if (!VALID_GSTIN_RE.test(upper)) return null;
  return upper.slice(0, 2);
}

/** Resolves CGST+SGST vs IGST automatically from company/party GSTINs when both exist, else uses quote setting. */
export function resolveQuoteTaxType(
  q: Pick<Quote, 'party' | 'taxType'>,
  companyGstin?: string,
): {
  taxType: QuoteTaxType;
  isAuto: boolean;
  companyState: string | null;
  partyState: string | null;
} {
  const companyState = getGstinStateCode(companyGstin);
  const partyState = getGstinStateCode(q.party?.gstin);
  if (companyState && partyState) {
    return {
      taxType: companyState === partyState ? 'cgst_sgst' : 'igst',
      isAuto: true,
      companyState,
      partyState,
    };
  }
  return {
    taxType: q.taxType ?? 'cgst_sgst',
    isAuto: false,
    companyState,
    partyState,
  };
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

/** Computes quote totals plus CGST+SGST / IGST breakdown without altering legacy grand totals. */
export function quoteTaxBreakdown(q: Quote, companyGstin?: string) {
  const base = quoteTotals(q);
  const resolved = resolveQuoteTaxType(q, companyGstin);
  if (q.gstRate <= 0 || base.gst <= 0) {
    return {
      ...base,
      ...resolved,
      cgstRate: 0,
      sgstRate: 0,
      igstRate: 0,
      cgst: 0,
      sgst: 0,
      igst: 0,
    };
  }
  if (resolved.taxType === 'igst') {
    return {
      ...base,
      ...resolved,
      cgstRate: 0,
      sgstRate: 0,
      igstRate: q.gstRate,
      cgst: 0,
      sgst: 0,
      igst: base.gst,
    };
  }
  const cgst = round2(base.gst / 2);
  const sgst = round2(base.gst - cgst);
  const halfRate = round2(q.gstRate / 2);
  return {
    ...base,
    ...resolved,
    cgstRate: halfRate,
    sgstRate: halfRate,
    igstRate: 0,
    cgst,
    sgst,
    igst: 0,
  };
}
