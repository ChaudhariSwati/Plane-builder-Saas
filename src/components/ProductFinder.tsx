import { useMemo, useState } from 'react';
import { useApp } from '../AppContext';
import { inr } from '../lib/format';
import { parseQuery, type Filters } from '../lib/pricing';
import type { SearchHit } from '../types';

interface Props {
  onAdd: (hit: SearchHit, qty: number) => void;
}

const fmtAmp = (a: number) => `${a} A`;
const fmtKa = (k: number) => `${k} kA`;
const fmtPole = (p: number) => `${p} Pole`;

/** Search products by name/specs and narrow down with filters (brand, category, rating, poles, kA…). */
export default function ProductFinder({ onAdd }: Props) {
  const { index } = useApp();
  const [q, setQ] = useState('');
  const [f, setF] = useState<Filters>({});
  const [qty, setQty] = useState<Record<string, number>>({});

  const parsed = useMemo(() => parseQuery(q), [q]);
  const eff: Filters = {
    ...Object.fromEntries(Object.entries(parsed.f).filter(([k]) => k !== 'category' && k !== 'accType')),
    ...Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== '')),
  };
  const facets = useMemo(() => index.facets(q, f), [index, q, f]);
  const { hits: results, isFuzzy } = useMemo(() => index.searchDetails(q, f, 60), [index, q, f]);
  const active =
    Object.values(eff).some((v) => v !== undefined && v !== '') ||
    parsed.words.length > 0 ||
    parsed.softTerms.length > 0;

  const set = (k: keyof Filters, v: string | number | undefined) => setF((x) => ({ ...x, [k]: v === '' ? undefined : v }));
  const sortNum = (m: Map<number, number>) => [...m.keys()].sort((a, b) => a - b);
  const sortStr = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);

  const cat = eff.category;
  const showAmp = !cat || ['MCB', 'MCCB', 'RCCB', 'RCBO', 'ACB', 'Isolator', 'Contactor', 'MPCB', 'Changeover'].includes(cat);
  const showKa = !cat || ['MCB', 'MCCB', 'ACB', 'RCBO', 'MPCB'].includes(cat);

  function sel<T extends string | number>(p: {
    label: string; k: keyof Filters; opts: T[]; fmt?: (v: T) => string; numeric?: boolean;
  }) {
    const cur = eff[p.k];
    return (
      <div className="field">
        <label>{p.label}</label>
        <select
          value={cur === undefined ? '' : String(cur)}
          onChange={(e) => set(p.k, e.target.value === '' ? undefined : p.numeric ? Number(e.target.value) : e.target.value)}
        >
          <option value="">Any</option>
          {cur !== undefined && !p.opts.includes(cur as T) && <option value={String(cur)}>{p.fmt ? p.fmt(cur as T) : String(cur)}</option>}
          {p.opts.map((o) => (
            <option key={String(o)} value={String(o)}>{p.fmt ? p.fmt(o) : String(o)}</option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div className="finder">
      <div className="field">
        <label htmlFor="pf-q">Search product</label>
        <input
          id="pf-q"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="e.g.  mccb 100a 4p 36ka   ·   rccb 63a 30ma   ·   spreader cvs   ·   contactor 32a"
          autoComplete="off"
        />
      </div>
      <div className="filters">
        {sel({label: "Brand", k: "brand", opts: sortStr(facets.brand)})}
        {sel({label: "Product", k: "category", opts: sortStr(facets.category)})}
        {showAmp && sel({label: "Rating", k: "amps", opts: sortNum(facets.amps), fmt: fmtAmp, numeric: true})}
        {sel({label: "Poles", k: "poles", opts: sortNum(facets.poles), fmt: fmtPole, numeric: true})}
        {showKa && sel({label: "Breaking cap.", k: "ka", opts: sortNum(facets.ka), fmt: fmtKa, numeric: true})}
        {(cat === 'MCB' || facets.curve.size > 0) && cat !== 'MCCB' && sel({ label: 'Curve', k: 'curve', opts: sortStr(facets.curve), fmt: (c) => `${c} curve` })}
        {(cat === 'MCCB Accessory' || f.accType || parsed.f.accType) && sel({label: "Accessory", k: "accType", opts: sortStr(facets.accType)})}
        {(active || Object.keys(f).length > 0) && (
          <button className="btn small ghost clear-f" onClick={() => { setF({}); setQ(''); }}>Clear all</button>
        )}
      </div>

      {!active ? (
        <p className="hint">Type what the customer asked for, or pick a product type and filters. Ratings, poles and kA come from the price list tables, so a few items may not have them.</p>
      ) : results.length === 0 ? (
        <div className="empty">No product matches. Remove a filter or change the words.</div>
      ) : (
        <>
          <p className="hint">
            {isFuzzy
              ? `No full match — Closest matches (${results.length >= 60 ? 'first 60' : results.length})`
              : results.length >= 60
                ? 'Showing the first 60 matches — add a filter to narrow down.'
                : `${results.length} match${results.length === 1 ? '' : 'es'}`}
          </p>
          <div className="table-wrap results">
            <table className="items">
              <thead>
                <tr><th>Cat No. / Description</th><th>Specs</th><th className="r">MRP</th><th className="r">Qty</th><th></th></tr>
              </thead>
              <tbody>
                {results.map((h) => {
                  const a = h.row[3] ?? {};
                  const id = h.list.id + h.row[0];
                  return (
                    <tr key={id}>
                      <td>
                        <div className="cat">{h.row[0]}</div>
                        <div className="desc">{h.row[1]}</div>
                        <span className="tag">{h.list.brand}</span>
                      </td>
                      <td className="specs">
                        {a.c && <span>{a.c}</span>}
                        {a.t && <span>{a.t}</span>}
                        {a.a != null && <span>{a.a} A</span>}
                        {a.p != null && <span>{a.p}P</span>}
                        {a.k != null && <span>{a.k} kA</span>}
                        {a.cv && <span>{a.cv} curve</span>}
                        {a.f?.length ? <span>{a.f.slice(0, 2).join('/')}</span> : null}
                      </td>
                      <td className="r nowrap strong">{inr(h.row[2])}</td>
                      <td className="r"><input className="mini" type="number" min={1} value={qty[id] ?? 1} aria-label={`Qty ${h.row[0]}`}
                        onChange={(e) => setQty((x) => ({ ...x, [id]: Math.max(1, Number(e.target.value) || 1) }))} /></td>
                      <td><button className="btn small primary" onClick={() => onAdd(h, qty[id] ?? 1)}>Add</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
