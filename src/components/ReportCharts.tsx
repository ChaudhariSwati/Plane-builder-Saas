import { useState } from 'react';
import { inr } from '../lib/format';
import type {
  FunnelStage,
  MonthlyTrendPoint,
  StaffLeaderboardRow,
  TopCustomerRow,
  TopProductRow,
} from '../lib/analytics';
import type { AgingBucketKey, BrandStockValueRow, PaymentAgingSummary } from '../lib/operations';

interface DualBarProps {
  title: string;
  subtitle: string;
  data: MonthlyTrendPoint[];
  seriesA: { key: 'quoted' | 'billed'; label: string; color: string; hoverColor: string };
  seriesB: { key: 'approved' | 'collected'; label: string; color: string; hoverColor: string };
  selectedMonth?: string;
  onSelectMonth?: (month: string) => void;
}

export function MonthlyDualBarChart({
  title,
  subtitle,
  data,
  seriesA,
  seriesB,
  selectedMonth,
  onSelectMonth,
}: DualBarProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const maxVal = Math.max(1000, ...data.flatMap((d) => [d[seriesA.key], d[seriesB.key]]));
  const hasData = data.some((d) => d[seriesA.key] > 0 || d[seriesB.key] > 0);
  const hovered = hoverIdx !== null ? data[hoverIdx] : null;

  const w = 520;
  const h = 196;
  const padL = 8;
  const padR = 8;
  const padT = 16;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const slotW = plotW / Math.max(1, data.length);
  const pairW = Math.min(44, slotW * 0.68);
  const barW = Math.max(6, (pairW - 4) / 2);

  return (
    <section className="dash-card chart-card">
      <div className="dash-card-head">
        <div>
          <h2>{title}</h2>
          <div className="small muted">{subtitle}</div>
        </div>
        {selectedMonth && onSelectMonth && (
          <button type="button" className="btn small ghost" onClick={() => onSelectMonth('')}>
            Clear ({selectedMonth})
          </button>
        )}
      </div>

      <div className="chart-legend-row">
        <span><i className="leg-box" style={{ background: seriesA.color }} /> {seriesA.label}</span>
        <span><i className="leg-box" style={{ background: seriesB.color }} /> {seriesB.label}</span>
        {hovered && (
          <span className="chart-hover-pill">
            <strong>{hovered.label}:</strong> {seriesA.label} {inr(hovered[seriesA.key])} · {seriesB.label} {inr(hovered[seriesB.key])}
          </span>
        )}
      </div>

      {!hasData ? (
        <div className="empty" style={{ flex: 1, display: 'grid', placeItems: 'center' }}>
          No data in this period. Adjust filters or add records.
        </div>
      ) : (
        <svg className="dash-svg" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={title}>
          {[0.25, 0.5, 0.75, 1].map((frac) => {
            const y = padT + plotH * (1 - frac);
            return <line key={frac} x1={padL} y1={y} x2={w - padR} y2={y} stroke="#eef2f7" strokeDasharray="3 3" />;
          })}
          <line x1={padL} y1={padT + plotH} x2={w - padR} y2={padT + plotH} stroke="#e5e7eb" />
          {data.map((d, i) => {
            const cx = padL + i * slotW + slotW / 2;
            const aH = Math.max(d[seriesA.key] > 0 ? 3 : 0, (d[seriesA.key] / maxVal) * plotH);
            const bH = Math.max(d[seriesB.key] > 0 ? 3 : 0, (d[seriesB.key] / maxVal) * plotH);
            const isHover = hoverIdx === i;
            const isSel = selectedMonth === d.month;
            return (
              <g
                key={d.month}
                className="chart-col-group"
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
                onClick={() => onSelectMonth?.(isSel ? '' : d.month)}
              >
                <rect
                  x={padL + i * slotW + 2}
                  y={padT}
                  width={Math.max(0, slotW - 4)}
                  height={plotH + padB}
                  rx="6"
                  fill={isSel ? 'rgba(29, 78, 216, 0.1)' : isHover ? 'rgba(29, 78, 216, 0.05)' : 'transparent'}
                />
                <rect
                  x={cx - barW - 2}
                  y={padT + plotH - aH}
                  width={barW}
                  height={aH}
                  rx="3"
                  fill={isHover || isSel ? seriesA.hoverColor : seriesA.color}
                  className="svg-bar-grow"
                />
                <rect
                  x={cx + 2}
                  y={padT + plotH - bH}
                  width={barW}
                  height={bH}
                  rx="3"
                  fill={isHover || isSel ? seriesB.hoverColor : seriesB.color}
                  className="svg-bar-grow"
                />
                <text
                  x={cx}
                  y={h - 8}
                  textAnchor="middle"
                  fontSize="10.5"
                  fill={isHover || isSel ? '#1d4ed8' : '#6b7280'}
                  fontWeight={isHover || isSel ? '700' : '400'}
                >
                  {d.label}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </section>
  );
}

export function SalesFunnelChart({
  stages,
  onNavigate,
}: {
  stages: FunnelStage[];
  onNavigate: (to: string) => void;
}) {
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const colors = ['#1d4ed8', '#2563eb', '#047857', '#d97706', '#059669'];
  const hasAny = stages.some((s) => s.count > 0);

  return (
    <section className="dash-card chart-card">
      <div className="dash-card-head">
        <div>
          <h2>Sales Conversion Funnel</h2>
          <div className="small muted">Leads → Quoted → Approved → Dispatched → Paid</div>
        </div>
      </div>
      {!hasAny ? (
        <div className="empty" style={{ flex: 1, display: 'grid', placeItems: 'center' }}>
          No funnel activity in the selected period.
        </div>
      ) : (
        <div className="pipeline-bars">
          {stages.map((stage, idx) => (
            <button
              key={stage.key}
              type="button"
              className="pipe-row report-bar-btn"
              onMouseEnter={() => setHoverKey(stage.key)}
              onMouseLeave={() => setHoverKey(null)}
              onClick={() => onNavigate(stage.to)}
            >
              <div className="pipe-meta">
                <span className="strong">
                  {stage.label}
                  {idx > 0 && (
                    <span className="badge gray" style={{ marginLeft: 6 }}>
                      {stage.pctFromPrev}% conv.
                    </span>
                  )}
                </span>
                <span className="strong">
                  {stage.count}
                  {hoverKey === stage.key && <span className="small muted"> ({stage.pctFromTop}% of top)</span>}
                </span>
              </div>
              <div className="meter-track" style={{ height: 14 }}>
                <div
                  className="meter-fill"
                  style={{
                    width: `${Math.max(stage.count > 0 ? 6 : 0, stage.pctFromTop)}%`,
                    background: colors[idx % colors.length],
                  }}
                />
              </div>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export function AgingDonutChart({
  aging,
  selectedBucket,
  onSelectBucket,
}: {
  aging: PaymentAgingSummary;
  selectedBucket: '' | AgingBucketKey;
  onSelectBucket: (bucket: '' | AgingBucketKey) => void;
}) {
  const [hoverKey, setHoverKey] = useState<AgingBucketKey | null>(null);
  const slices: Array<{ key: AgingBucketKey; label: string; color: string; amount: number; count: number }> = [
    { key: 'current', label: 'Not Due', color: '#047857', amount: aging.current.amount, count: aging.current.count },
    { key: '0-30', label: '0–30 Days', color: '#d97706', amount: aging.bucket0_30.amount, count: aging.bucket0_30.count },
    { key: '31-60', label: '31–60 Days', color: '#ea580c', amount: aging.bucket31_60.amount, count: aging.bucket31_60.count },
    { key: '60+', label: '60+ Days', color: '#b91c1c', amount: aging.bucket60Plus.amount, count: aging.bucket60Plus.count },
  ];
  const total = slices.reduce((s, x) => s + x.amount, 0);
  const activeKey = hoverKey || (selectedBucket || null);
  const activeSlice = slices.find((s) => s.key === activeKey);

  const size = 154;
  const stroke = 18;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  return (
    <section className="dash-card chart-card">
      <div className="dash-card-head">
        <div>
          <h2>Receivables Aging</h2>
          <div className="small muted">Click a slice to filter pending balances below</div>
        </div>
        {selectedBucket && (
          <button type="button" className="btn small ghost" onClick={() => onSelectBucket('')}>
            Clear
          </button>
        )}
      </div>

      {total <= 0 ? (
        <div className="empty" style={{ flex: 1, display: 'grid', placeItems: 'center' }}>
          No pending receivables for the selected filters.
        </div>
      ) : (
        <div className="donut-wrap">
          <div className="donut-box">
            <svg viewBox={`0 0 ${size} ${size}`} className="donut-svg" role="img" aria-label="Receivables Aging Donut">
              <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#eef2f7" strokeWidth={stroke} />
              {slices.map((sl) => {
                if (sl.amount <= 0) return null;
                const len = (sl.amount / total) * circ;
                const curOffset = offset;
                offset += len;
                const isAct = activeKey === sl.key;
                return (
                  <circle
                    key={sl.key}
                    cx={size / 2}
                    cy={size / 2}
                    r={r}
                    fill="none"
                    stroke={sl.color}
                    strokeWidth={isAct ? stroke + 4 : stroke}
                    strokeDasharray={`${len} ${circ}`}
                    strokeDashoffset={-curOffset}
                    transform={`rotate(-90 ${size / 2} ${size / 2})`}
                    className="donut-arc"
                    onMouseEnter={() => setHoverKey(sl.key)}
                    onMouseLeave={() => setHoverKey(null)}
                    onClick={() => onSelectBucket(selectedBucket === sl.key ? '' : sl.key)}
                  />
                );
              })}
            </svg>
            <div className="donut-center">
              <strong style={{ fontSize: 15, color: activeSlice?.color ?? 'var(--ink)' }}>
                {inr(activeSlice ? activeSlice.amount : total)}
              </strong>
              <small>{activeSlice ? `${activeSlice.label} (${activeSlice.count})` : 'Total Due'}</small>
            </div>
          </div>

          <div className="donut-legend">
            {slices.map((sl) => (
              <button
                key={sl.key}
                type="button"
                className={`legend-item${selectedBucket === sl.key || hoverKey === sl.key ? ' active' : ''}`}
                style={{ width: '100%', background: selectedBucket === sl.key ? 'var(--brand-soft)' : '#fff', textAlign: 'left' }}
                onMouseEnter={() => setHoverKey(sl.key)}
                onMouseLeave={() => setHoverKey(null)}
                onClick={() => onSelectBucket(selectedBucket === sl.key ? '' : sl.key)}
              >
                <span className="dash-dot" style={{ background: sl.color }} />
                <div>
                  <div className="small muted">{sl.label} ({sl.count})</div>
                  <strong>{inr(sl.amount)}</strong>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export function TopCustomersCard({
  rows,
  selectedCustomer,
  onSelectCustomer,
}: {
  rows: TopCustomerRow[];
  selectedCustomer: string;
  onSelectCustomer: (c: string) => void;
}) {
  const maxVal = Math.max(1, ...rows.map((r) => r.amount));
  return (
    <section className="dash-card chart-card">
      <div className="dash-card-head">
        <div>
          <h2>Top 5 Customers</h2>
          <div className="small muted">Click a bar to filter the balances table</div>
        </div>
        {selectedCustomer && (
          <button type="button" className="btn small ghost" onClick={() => onSelectCustomer('')}>Clear</button>
        )}
      </div>
      {rows.length === 0 ? (
        <div className="empty" style={{ flex: 1, display: 'grid', placeItems: 'center' }}>No customer orders yet.</div>
      ) : (
        <div className="pipeline-bars">
          {rows.map((r) => {
            const pct = Math.round((r.amount / maxVal) * 100);
            const isSel = selectedCustomer === r.customer;
            return (
              <button
                key={r.customer}
                type="button"
                className={`pipe-row report-bar-btn${isSel ? ' selected' : ''}`}
                title={`${r.customer}: ${inr(r.amount)} (${r.quoteCount} quotes, Balance ${inr(r.balance)})`}
                onClick={() => onSelectCustomer(isSel ? '' : r.customer)}
              >
                <div className="pipe-meta">
                  <span className="strong">{r.customer}</span>
                  <span className="nowrap small">{inr(r.amount)} <span className="muted">({r.quoteCount})</span></span>
                </div>
                <div className="meter-track">
                  <div className="meter-fill blue" style={{ width: `${Math.max(4, pct)}%` }} />
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function TopProductsCard({ rows }: { rows: TopProductRow[] }) {
  const maxVal = Math.max(1, ...rows.map((r) => r.revenue));
  return (
    <section className="dash-card chart-card">
      <div className="dash-card-head">
        <div>
          <h2>Top 5 Products</h2>
          <div className="small muted">By quoted value in selected period</div>
        </div>
      </div>
      {rows.length === 0 ? (
        <div className="empty" style={{ flex: 1, display: 'grid', placeItems: 'center' }}>No line items in this period.</div>
      ) : (
        <div className="pipeline-bars">
          {rows.map((r) => {
            const pct = Math.round((r.revenue / maxVal) * 100);
            return (
              <div key={`${r.cat}-${r.brand}`} className="pipe-row" title={`${r.desc} (${r.brand}) · Qty ${r.qty} · ${inr(r.revenue)}`}>
                <div className="pipe-meta">
                  <span className="strong">{r.cat} <span className="small muted">· {r.brand}</span></span>
                  <span className="nowrap small">{inr(r.revenue)} <span className="muted">({r.qty} qty)</span></span>
                </div>
                <div className="meter-track">
                  <div className="meter-fill green" style={{ width: `${Math.max(4, pct)}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function StockByBrandCard({
  rows,
  selectedBrand,
  onSelectBrand,
}: {
  rows: BrandStockValueRow[];
  selectedBrand: string;
  onSelectBrand: (brand: string) => void;
}) {
  return (
    <section className="dash-card chart-card">
      <div className="dash-card-head">
        <div>
          <h2>Stock Value by Brand</h2>
          <div className="small muted">Click a brand to filter balances &amp; metrics</div>
        </div>
        {selectedBrand && (
          <button type="button" className="btn small ghost" onClick={() => onSelectBrand('')}>Clear</button>
        )}
      </div>
      {rows.length === 0 ? (
        <div className="empty" style={{ flex: 1, display: 'grid', placeItems: 'center' }}>No inventory items found.</div>
      ) : (
        <div className="pipeline-bars">
          {rows.map((r) => {
            const isSel = selectedBrand.toLowerCase() === r.brand.toLowerCase();
            return (
              <button
                key={r.brand}
                type="button"
                className={`pipe-row report-bar-btn${isSel ? ' selected' : ''}`}
                title={`${r.brand}: ${inr(r.totalValue)} (${r.skuCount} SKUs, ${r.totalUnits} units)`}
                onClick={() => onSelectBrand(isSel ? '' : r.brand)}
              >
                <div className="pipe-meta">
                  <span className="strong">{r.brand} <span className="small muted">({r.skuCount} SKUs)</span></span>
                  <span className="nowrap small">{inr(r.totalValue)} <span className="muted">({r.sharePct}%)</span></span>
                </div>
                <div className="meter-track">
                  <div className="meter-fill amber" style={{ width: `${Math.max(3, r.sharePct)}%` }} />
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function StaffLeaderboardCard({
  rows,
  selectedStaffId,
  onSelectStaff,
}: {
  rows: StaffLeaderboardRow[];
  selectedStaffId: string;
  onSelectStaff: (id: string) => void;
}) {
  return (
    <section className="dash-card chart-card">
      <div className="dash-card-head">
        <div>
          <h2>Staff Leaderboard</h2>
          <div className="small muted">Click a staff row to filter balances below</div>
        </div>
        {selectedStaffId && (
          <button type="button" className="btn small ghost" onClick={() => onSelectStaff('')}>Clear</button>
        )}
      </div>
      {rows.length === 0 ? (
        <div className="empty" style={{ flex: 1, display: 'grid', placeItems: 'center' }}>Add staff in HRMS to track leaderboard.</div>
      ) : (
        <div className="table-wrap" style={{ marginTop: 4 }}>
          <table className="items">
            <thead>
              <tr>
                <th>Staff</th>
                <th className="r">Leads</th>
                <th className="r">Quotes</th>
                <th className="r">Approved</th>
                <th className="r">Win %</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const isSel = selectedStaffId === r.employeeId;
                return (
                  <tr
                    key={r.employeeId}
                    className={isSel ? 'report-row-selected' : undefined}
                    style={{ cursor: 'pointer' }}
                    onClick={() => onSelectStaff(isSel ? '' : r.employeeId)}
                  >
                    <td>
                      <div className="strong small">{r.name}</div>
                      <div className="desc">{r.role}</div>
                    </td>
                    <td className="r">{r.leads}</td>
                    <td className="r">{r.quotes}</td>
                    <td className="r nowrap strong green">{inr(r.approvedValue)}</td>
                    <td className="r">{r.winRatePct}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
