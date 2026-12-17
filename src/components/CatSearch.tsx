import { useMemo, useRef, useState } from 'react';
import { useApp } from '../AppContext';
import { inr } from '../lib/format';
import type { SearchHit } from '../types';

interface Props {
  onAdd: (hit: SearchHit, typed: string, qty: number) => void;
}

/** Cat No. box with live suggestions, keyboard navigation and a quantity field. */
export default function CatSearch({ onAdd }: Props) {
  const { index } = useApp();
  const [text, setText] = useState('');
  const [qty, setQty] = useState('1');
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const catRef = useRef<HTMLInputElement>(null);

  const { hits: suggestions, isFuzzy } = useMemo(() => index.suggestDetails(text, 8), [index, text]);
  const exact = useMemo(() => index.find(text), [index, text]);

  function commit(hit?: SearchHit) {
    const chosen = hit ?? exact[0] ?? (open && !isFuzzy ? suggestions[active] : undefined);
    if (!text.trim()) return;
    if (!chosen) {
      setError(
        isFuzzy && suggestions.length
          ? 'Closest matches shown — click an item from the list to add.'
          : `"${text.toUpperCase()}" is not in any active price list.`,
      );
      return;
    }
    onAdd(chosen, chosen === exact[0] ? text : chosen.row[0], Math.max(1, Number(qty) || 1));
    setText('');
    setQty('1');
    setError('');
    setOpen(false);
    setActive(0);
    catRef.current?.focus();
  }

  return (
    <div className="search">
      <div className="search-row">
        <div className="field grow">
          <label htmlFor="cat">Cat No. or item name</label>
          <input
            id="cat"
            ref={catRef}
            className="cat-input"
            value={text}
            autoComplete="off"
            placeholder="e.g. BB40630C  or  rccb 25a"
            onChange={(e) => {
              setText(e.target.value);
              setOpen(true);
              setActive(0);
              setError('');
            }}
            onBlur={() => window.setTimeout(() => setOpen(false), 150)}
            onFocus={() => setOpen(true)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, suggestions.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                commit();
              } else if (e.key === 'Escape') setOpen(false);
            }}
          />
        </div>
        <div className="field qty">
          <label htmlFor="qty">Qty</label>
          <input id="qty" type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && commit()} />
        </div>
        <button className="btn primary add-btn" onClick={() => commit()}>Add item</button>
      </div>

      {open && suggestions.length > 0 && (
        <ul className="suggest" role="listbox">
          {isFuzzy && <li className="s-head" role="presentation">Closest matches</li>}
          {suggestions.map((h, i) => (
            <li
              key={h.list.id + h.row[0]}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'on' : ''}
              onMouseDown={(e) => {
                e.preventDefault();
                commit(h);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="s-cat">{h.row[0]}</span>
              <span className="s-desc">
                {h.row[1]}
                <em>
                  {[
                    h.list.brand,
                    h.row[3]?.a != null ? `${h.row[3].a}A` : '',
                    h.row[3]?.p != null ? `${h.row[3].p}P` : '',
                    h.row[3]?.k != null ? `${h.row[3].k}kA` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </em>
              </span>
              <span className="s-mrp">{inr(h.row[2])}</span>
            </li>
          ))}
        </ul>
      )}
      <p className={'hint' + (error ? ' err' : '')}>
        {error ||
          (exact[0]
            ? `${exact[0].row[1]} · MRP ${inr(exact[0].row[2])}${exact[0].suffix ? ` · suffix ${exact[0].suffix}` : ''} — press Enter to add`
            : 'Type a Cat No. and press Enter. Use ↑ ↓ to pick from the list.')}
      </p>
    </div>
  );
}
