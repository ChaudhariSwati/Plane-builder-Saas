import { useMemo, useState } from 'react';
import { useApp } from '../AppContext';
import { inr } from '../lib/format';
import type { QuoteItem, SearchHit } from '../types';

interface Props {
  items: QuoteItem[];
  onAdd: (hit: SearchHit, qty: number) => void;
}

/** For every MCCB / ACB in the quote, lists the accessories that fit it (spreaders, handles, aux contacts…). */
export default function AccessoryPanel({ items, onAdd }: Props) {
  const { index } = useApp();
  const [open, setOpen] = useState<string | null>(null);
  const [tab, setTab] = useState<Record<string, string>>({});

  const breakers = useMemo(() => {
    const seen = new Set<string>();
    const out: { item: QuoteItem; acc: NonNullable<ReturnType<typeof index.accessoriesFor>> }[] = [];
    for (const it of items) {
      const acc = index.accessoriesFor(it);
      if (!acc || !acc.groups.length) continue;
      const key = it.listId + acc.frame.join('/') + (acc.poles ?? '');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ item: it, acc });
    }
    return out;
  }, [items, index]);

  if (!breakers.length) return null;

  return (
    <div className="acc-panel">
      <h3>Accessories for the breakers in this quote</h3>
      {breakers.map(({ item, acc }) => {
        const id = item.id;
        const isOpen = open === id || (open === null && breakers[0].item.id === id);
        const current = tab[id] ?? acc.groups[0][0];
        const group = acc.groups.find((g) => g[0] === current)?.[1] ?? [];
        return (
          <div className="acc-card" key={id}>
            <button className="acc-head" onClick={() => setOpen(isOpen ? '' : id)} aria-expanded={isOpen}>
              <span>
                <strong>{item.cat}</strong> · {item.brand}
                {acc.frame.length ? ` · ${acc.frame.slice(0, 2).join('/')}` : ''}
                {acc.poles ? ` · ${acc.poles}P` : ''}
              </span>
              <span className="muted small">{acc.groups.reduce((n, g) => n + g[1].length, 0)} accessories {isOpen ? '▲' : '▼'}</span>
            </button>
            {isOpen && (
              <>
                <div className="chips">
                  {acc.groups.map(([t, list]) => (
                    <button key={t} className={'chip' + (t === current ? ' on' : '')} onClick={() => setTab((x) => ({ ...x, [id]: t }))}>
                      {t} <em>{list.length}</em>
                    </button>
                  ))}
                </div>
                <ul className="acc-list">
                  {group.slice(0, 40).map((h: SearchHit) => (
                    <li key={h.row[0]}>
                      <div>
                        <div className="cat">{h.row[0]}</div>
                        <div className="desc">{h.row[1]}</div>
                      </div>
                      <span className="strong nowrap">{inr(h.row[2])}</span>
                      <button className="btn small" onClick={() => onAdd(h, 1)}>+ Add</button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        );
      })}
      <p className="hint">Matched by brand, frame and poles from the price list. Check the price list once before final quotation.</p>
    </div>
  );
}
