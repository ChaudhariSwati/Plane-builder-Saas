import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { inr } from '../lib/format';
import type { DashboardAnalytics } from '../lib/operations';

interface AnimatedNumberProps {
  value: number;
  formatter?: (n: number) => string;
  durationMs?: number;
}

export function AnimatedNumber({ value, formatter, durationMs = 520 }: AnimatedNumberProps) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    const start = prevRef.current;
    const end = value;
    prevRef.current = value;
    if (start === end) {
      setDisplay(end);
      return;
    }
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setDisplay(end);
      return;
    }

    let rafId = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - t0) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(start + (end - start) * eased);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        setDisplay(end);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, durationMs]);

  return <>{formatter ? formatter(Math.round(display)) : Math.round(display).toLocaleString('en-IN')}</>;
}

interface KpiSparklineProps {
  values: number[];
  color: string;
}

export function KpiSparkline({ values, color }: KpiSparklineProps) {
  const gradId = useId();
  const safe = values.length > 1 ? values : [0, ...(values.length ? values : [0])];
  const max = Math.max(1, ...safe);
  const w = 88;
  const h = 28;
  const padY = 3;

  const points = safe.map((v, idx) => {
    const x = (idx / (safe.length - 1)) * w;
    const y = h - padY - (Math.max(0, v) / max) * (h - padY * 2);
    return { x, y };
  });

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${w},${h} L0,${h} Z`;
  const last = points[points.length - 1];

  return (
    <svg className="kpi-spark" viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="svg-draw"
      />
      <circle cx={last.x} cy={last.y} r="2.75" fill={color} />
    </svg>
  );
}

interface CashflowPipelineChartProps {
  analytics: DashboardAnalytics;
}

export function CashflowPipelineChart({ analytics }: CashflowPipelineChartProps) {
  const [tab, setTab] = useState<'trend' | 'pipeline' | 'health'>('trend');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const chartWrapRef = useRef<HTMLDivElement>(null);
  const [chartWidth, setChartWidth] = useState(640);

  useEffect(() => {
    const el = chartWrapRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setChartWidth(next);
    };
    measure();
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [tab]);

  const { dailyTrend, quotePipeline, leadBreakdown, receivables, stockHealth, complaintPriority } = analytics;
  const maxMoney = useMemo(
    () => Math.max(1000, ...dailyTrend.flatMap((d) => [d.quoted, d.collected])),
    [dailyTrend],
  );
  const hasActivity = dailyTrend.some((d) => d.quoted > 0 || d.collected > 0 || d.followUps > 0);
  const totalQuotes = quotePipeline.reduce((s, p) => s + p.count, 0);
  const totalQuoted7d = dailyTrend.reduce((s, d) => s + d.quoted, 0);
  const totalCollected7d = dailyTrend.reduce((s, d) => s + d.collected, 0);
  const totalExposure = receivables.collected + receivables.pending;

  // Match SVG viewBox 1:1 to rendered pixel width so bars, dots, and labels never stretch on wide screens
  const w = Math.max(260, chartWidth);
  const h = w < 440 ? 210 : w < 900 ? 260 : 285;
  const padL = w < 440 ? 8 : 14;
  const padR = w < 440 ? 8 : 14;
  const padT = 18;
  const padB = 34;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const slotW = plotW / Math.max(1, dailyTrend.length);
  const axisFontSize = w < 480 ? 12.5 : 14;

  const collectedPoints = dailyTrend.map((d, i) => {
    const cx = padL + i * slotW + slotW / 2;
    const cy = padT + plotH - (d.collected / maxMoney) * plotH;
    return { x: cx, y: cy };
  });
  const collectedLine = collectedPoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');

  const hovered = hoverIdx !== null ? dailyTrend[hoverIdx] : null;

  return (
    <section className="zb-card zb-cashflow-card">
      <div className="zb-card-head">
        <div>
          <h2 className="zb-dashed-title">
            {tab === 'trend' ? 'Cash Flow' : tab === 'pipeline' ? 'Sales & Lead Pipeline' : 'Stock & Service Health'}
          </h2>
          <div className="small muted" style={{ marginTop: 2 }}>
            {tab === 'trend'
              ? 'Last 7 days quoted value vs collections received'
              : tab === 'pipeline'
                ? `${totalQuotes} quotes · ${leadBreakdown.overdue + leadBreakdown.today} urgent follow-ups`
                : `${stockHealth.total} inventory SKUs · ${complaintPriority.total} active tickets`}
          </div>
        </div>
        <div className="seg-tabs" role="tablist" aria-label="Activity chart mode">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'trend'}
            className={tab === 'trend' ? 'on' : ''}
            onClick={() => setTab('trend')}
          >
            Cash Flow
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'pipeline'}
            className={tab === 'pipeline' ? 'on' : ''}
            onClick={() => setTab('pipeline')}
          >
            Pipeline
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'health'}
            className={tab === 'health' ? 'on' : ''}
            onClick={() => setTab('health')}
          >
            Health
          </button>
        </div>
      </div>

      {tab === 'trend' ? (
        <div className="zb-cf-layout">
          <div className="chart-stage">
            <div className="chart-legend-row">
              <span><i className="leg-box blue" /> Quoted Value</span>
              <span><i className="leg-dot green" /> Collected</span>
              {hovered && (
                <span className="chart-hover-pill">
                  <strong>{hovered.label}:</strong> Quoted {inr(hovered.quoted)} · Paid {inr(hovered.collected)}
                  {hovered.followUps > 0 ? ` · ${hovered.followUps} follow-up${hovered.followUps === 1 ? '' : 's'}` : ''}
                </span>
              )}
            </div>
            <div ref={chartWrapRef} className="zb-cf-chart-wrap">
              <svg className="dash-svg" width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label="7-Day Quoted and Collected Chart">
                {[0.25, 0.5, 0.75, 1].map((frac) => {
                  const y = padT + plotH * (1 - frac);
                  return (
                    <line
                      key={frac}
                      x1={padL}
                      y1={y}
                      x2={w - padR}
                      y2={y}
                      stroke="#eef2f7"
                      strokeDasharray="3 3"
                    />
                  );
                })}
                <line x1={padL} y1={padT + plotH} x2={w - padR} y2={padT + plotH} stroke="#e5e7eb" />

                {dailyTrend.map((d, i) => {
                  const barW = Math.min(34, Math.max(12, slotW * 0.34));
                  const xCenter = padL + i * slotW + slotW / 2;
                  const quotedH = Math.max(d.quoted > 0 ? 4 : 0, (d.quoted / maxMoney) * plotH);
                  const yBar = padT + plotH - quotedH;
                  const isHover = hoverIdx === i;

                  return (
                    <g
                      key={d.date}
                      className="chart-col-group"
                      onMouseEnter={() => setHoverIdx(i)}
                      onMouseLeave={() => setHoverIdx(null)}
                    >
                      <rect
                        x={padL + i * slotW}
                        y={padT}
                        width={slotW}
                        height={plotH + padB}
                        fill={isHover ? 'rgba(64, 141, 251, 0.06)' : 'transparent'}
                        rx="6"
                      />
                      <rect
                        x={xCenter - barW / 2}
                        y={yBar}
                        width={barW}
                        height={quotedH}
                        rx="4"
                        fill={isHover ? '#2563eb' : '#93c5fd'}
                        className="svg-bar-grow"
                      />
                      <text
                        x={xCenter}
                        y={h - 10}
                        textAnchor="middle"
                        fontSize={axisFontSize}
                        fill={isHover ? '#2563eb' : '#475569'}
                        fontWeight={isHover ? '600' : '500'}
                      >
                        {w < 420 ? d.label.slice(0, 6) : d.label}
                      </text>
                    </g>
                  );
                })}

                <path
                  d={collectedLine}
                  fill="none"
                  stroke="#059669"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="svg-draw"
                />
                {collectedPoints.map((p, i) => (
                  <circle
                    key={dailyTrend[i].date}
                    cx={p.x}
                    cy={p.y}
                    r={hoverIdx === i ? 5.5 : 4}
                    fill="#fff"
                    stroke="#059669"
                    strokeWidth="2.2"
                  />
                ))}
              </svg>
            </div>
            {!hasActivity && (
              <div className="chart-empty-note">
                Create quotations or log payments to populate the 7-day trend graph.
              </div>
            )}
          </div>

          <aside className="zb-cf-side" aria-label="Cash flow summary">
            <div className="zb-cf-stat">
              <div className="small muted"><span className="zb-dot gray" /> Total Quoted (7d)</div>
              <strong>{inr(totalQuoted7d)}</strong>
            </div>
            <div className="zb-cf-stat">
              <div className="small muted"><span className="zb-dot green" /> Incoming ( + )</div>
              <strong style={{ color: '#059669' }}>{inr(totalCollected7d)}</strong>
            </div>
            <div className="zb-cf-stat">
              <div className="small muted"><span className="zb-dot red" /> Pending Balance ( - )</div>
              <strong style={{ color: receivables.pending > 0 ? '#dc2626' : undefined }}>{inr(receivables.pending)}</strong>
            </div>
            <div className="zb-cf-stat">
              <div className="small muted"><span className="zb-dot blue" /> Collected Total ( = )</div>
              <strong style={{ color: '#2563eb' }}>
                {inr(receivables.collected)}
                {totalExposure > 0 ? ` (${receivables.collectionRatePct}%)` : ''}
              </strong>
            </div>
          </aside>
        </div>
      ) : tab === 'pipeline' ? (
        <div className="pipeline-bars">
          {quotePipeline.map((p) => {
            const pct = totalQuotes > 0 ? Math.round((p.count / totalQuotes) * 100) : 0;
            const tone =
              p.status === 'Approved'
                ? 'green'
                : p.status === 'Sent'
                  ? 'blue'
                  : p.status === 'Revised'
                    ? 'amber'
                    : p.status === 'Rejected'
                      ? 'red'
                      : 'gray';
            return (
              <div key={p.status} className="pipe-row">
                <div className="pipe-meta">
                  <span className="strong">{p.status}</span>
                  <span className="muted">
                    {p.count} ({pct}%) · {inr(p.amount)}
                  </span>
                </div>
                <div className="meter-track">
                  <div className={`meter-fill ${tone}`} style={{ width: `${Math.max(p.count > 0 ? 6 : 0, pct)}%` }} />
                </div>
              </div>
            );
          })}
          <div className="lead-pill-strip">
            <span className="badge red">Overdue: {leadBreakdown.overdue}</span>
            <span className="badge amber">Today: {leadBreakdown.today}</span>
            <span className="badge blue">Upcoming: {leadBreakdown.upcoming}</span>
            <span className="badge green">Won/Closed: {leadBreakdown.closed}</span>
          </div>
        </div>
      ) : (
        <div className="pipeline-bars">
          <div className="pipe-row">
            <div className="pipe-meta">
              <span className="strong">Inventory Stock Status</span>
              <span className="muted">
                {stockHealth.healthy} healthy · {stockHealth.low} low · {stockHealth.outOfStock} empty
              </span>
            </div>
            <div className="stacked-bar">
              {stockHealth.total > 0 ? (
                <>
                  <div
                    className="meter-fill green"
                    style={{ width: `${(stockHealth.healthy / stockHealth.total) * 100}%` }}
                  />
                  <div
                    className="meter-fill amber"
                    style={{ width: `${(stockHealth.low / stockHealth.total) * 100}%` }}
                  />
                  <div
                    className="meter-fill red"
                    style={{ width: `${(stockHealth.outOfStock / stockHealth.total) * 100}%` }}
                  />
                </>
              ) : (
                <div className="meter-fill gray" style={{ width: '100%' }} />
              )}
            </div>
          </div>

          <div className="pipe-row">
            <div className="pipe-meta">
              <span className="strong">Open Complaints Priority</span>
              <span className="muted">
                {complaintPriority.critical} critical · {complaintPriority.high} high · {complaintPriority.medium + complaintPriority.low} normal
              </span>
            </div>
            <div className="stacked-bar">
              {complaintPriority.total > 0 ? (
                <>
                  <div
                    className="meter-fill red"
                    style={{ width: `${(complaintPriority.critical / complaintPriority.total) * 100}%` }}
                  />
                  <div
                    className="meter-fill amber"
                    style={{ width: `${(complaintPriority.high / complaintPriority.total) * 100}%` }}
                  />
                  <div
                    className="meter-fill blue"
                    style={{ width: `${((complaintPriority.medium + complaintPriority.low) / complaintPriority.total) * 100}%` }}
                  />
                </>
              ) : (
                <div className="meter-fill green" style={{ width: '100%' }} />
              )}
            </div>
          </div>

          <div className="lead-pill-strip">
            <span className="badge green">Healthy SKUs: {stockHealth.healthy}</span>
            <span className="badge amber">Low Stock: {stockHealth.low}</span>
            <span className="badge red">Critical Tickets: {complaintPriority.critical}</span>
          </div>
        </div>
      )}
    </section>
  );
}

export interface MonthlyQuotedCollectedPoint {
  monthKey: string; // YYYY-MM
  label: string; // e.g. Jul
  quoted: number;
  collected: number;
}

interface QuotedVsCollectedChartProps {
  data: MonthlyQuotedCollectedPoint[];
}

/** 6-month grouped bar chart (Royal Blue: quoted, Copper: collected) with 1:1 responsive SVG sizing. */
export function QuotedVsCollectedChart({ data }: QuotedVsCollectedChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [chartW, setChartW] = useState(640);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setChartW(next);
    };
    measure();
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const maxVal = Math.max(1000, ...data.flatMap((d) => [d.quoted, d.collected]));
  const hasAny = data.some((d) => d.quoted > 0 || d.collected > 0);
  const w = Math.max(260, chartW);
  const h = w < 440 ? 210 : 250;
  const padL = 12;
  const padR = 12;
  const padT = 16;
  const padB = 34;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const slotW = plotW / Math.max(1, data.length);
  const pairGap = Math.min(8, Math.max(3, slotW * 0.06));
  const barW = Math.min(28, Math.max(9, (slotW * 0.56 - pairGap) / 2));
  const axisFont = w < 420 ? 12 : 13.5;
  const hovered = hoverIdx !== null ? data[hoverIdx] : null;

  return (
    <div className="pd-chart-body">
      <div className="pd-chart-meta">
        <span className="small muted">Blue: quoted · Copper: collected</span>
        {hovered && (
          <span className="pd-hover-pill">
            <strong>{hovered.label}:</strong> Quoted {inr(hovered.quoted)} · Collected {inr(hovered.collected)}
          </span>
        )}
      </div>
      <div ref={wrapRef} className="zb-cf-chart-wrap">
        <svg className="dash-svg" width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Quoted vs collected by month">
          {[0.33, 0.66, 1].map((frac) => {
            const y = padT + plotH * (1 - frac);
            return <line key={frac} x1={padL} y1={y} x2={w - padR} y2={y} stroke="#f1f5f9" strokeDasharray="3 3" />;
          })}
          <line x1={padL} y1={padT + plotH} x2={w - padR} y2={padT + plotH} stroke="#e2e8f0" />

          {data.map((d, i) => {
            const cx = padL + i * slotW + slotW / 2;
            const qH = d.quoted > 0 ? Math.max(6, (d.quoted / maxVal) * plotH) : 0;
            const cH = d.collected > 0 ? Math.max(6, (d.collected / maxVal) * plotH) : 0;
            const isHover = hoverIdx === i;

            return (
              <g
                key={d.monthKey}
                className="chart-col-group"
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
              >
                <rect
                  x={padL + i * slotW + 2}
                  y={padT}
                  width={Math.max(0, slotW - 4)}
                  height={plotH + padB}
                  fill={isHover ? 'rgba(29, 78, 216, 0.05)' : 'transparent'}
                  rx="8"
                />
                <rect
                  x={cx - barW - pairGap / 2}
                  y={padT + plotH - qH}
                  width={barW}
                  height={qH}
                  rx="4"
                  fill={isHover ? '#1e40af' : '#1d4ed8'}
                  className="svg-bar-grow"
                />
                <rect
                  x={cx + pairGap / 2}
                  y={padT + plotH - cH}
                  width={barW}
                  height={cH}
                  rx="4"
                  fill={isHover ? '#b45309' : '#d97f45'}
                  className="svg-bar-grow"
                />
                <text
                  x={cx}
                  y={h - 10}
                  textAnchor="middle"
                  fontSize={axisFont}
                  fontWeight={isHover ? '600' : '500'}
                  fill={isHover ? '#1d4ed8' : '#64748b'}
                >
                  {d.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      {!hasAny && (
        <div className="chart-empty-note">Create quotes or record payments to populate the 6-month trend.</div>
      )}
    </div>
  );
}

interface CollectionGaugeProps {
  collected: number;
  target: number;
  subtitle?: string;
}

/** Crisp semi-circle arc gauge displaying monthly collection rate. */
export function CollectionGauge({ collected, target, subtitle }: CollectionGaugeProps) {
  const pct = target > 0 ? Math.min(100, Math.round((collected / target) * 100)) : 0;
  const r = 74;
  const cx = 100;
  const cy = 96;
  const startX = cx - r;
  const endX = cx + r;
  const arcPath = `M ${startX} ${cy} A ${r} ${r} 0 0 1 ${endX} ${cy}`;
  const semiLen = Math.PI * r;
  const fillLen = (pct / 100) * semiLen;

  return (
    <div className="pd-gauge-wrap">
      <svg className="pd-gauge-svg" viewBox="0 0 200 112" role="img" aria-label={`Collection rate ${pct}%`}>
        <path
          d={arcPath}
          fill="none"
          stroke="#e5e9f2"
          strokeWidth="18"
          strokeLinecap="butt"
        />
        {pct > 0 && (
          <path
            d={arcPath}
            fill="none"
            stroke="#1d4ed8"
            strokeWidth="18"
            strokeDasharray={`${fillLen} ${semiLen}`}
            strokeLinecap="butt"
            className="donut-arc"
          />
        )}
        <text x={cx} y={cy - 10} textAnchor="middle" fontSize="30" fontWeight="700" fill="#0f172a">
          {pct}%
        </text>
      </svg>
      <div className="small muted pd-gauge-caption">
        {subtitle || `${inr(collected)} of ${inr(target)} collected`}
      </div>
    </div>
  );
}

interface HealthDonutChartProps {
  analytics: DashboardAnalytics;
}

export function HealthDonutChart({ analytics }: HealthDonutChartProps) {
  const [tab, setTab] = useState<'receivables' | 'health'>('receivables');
  const [activeSlice, setActiveSlice] = useState<'collected' | 'pending' | null>(null);

  const { receivables, stockHealth, complaintPriority } = analytics;
  const totalExposure = receivables.collected + receivables.pending;

  const size = 148;
  const stroke = 16;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const collectedFrac = totalExposure > 0 ? receivables.collected / totalExposure : 0;
  const pendingFrac = totalExposure > 0 ? receivables.pending / totalExposure : 0;
  const collectedLen = collectedFrac * circ;
  const pendingLen = pendingFrac * circ;

  return (
    <section className="dash-card chart-card">
      <div className="dash-card-head">
        <div>
          <h2>{tab === 'receivables' ? 'Receivables Breakdown' : 'Stock & Service Health'}</h2>
          <div className="small muted">
            {tab === 'receivables'
              ? `${receivables.collectionRatePct}% collected of ${inr(totalExposure)}`
              : `${stockHealth.total} inventory SKUs · ${complaintPriority.total} active tickets`}
          </div>
        </div>
        <div className="seg-tabs" role="tablist" aria-label="Health chart mode">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'receivables'}
            className={tab === 'receivables' ? 'on' : ''}
            onClick={() => setTab('receivables')}
          >
            Receivables
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'health'}
            className={tab === 'health' ? 'on' : ''}
            onClick={() => setTab('health')}
          >
            Operations
          </button>
        </div>
      </div>

      {tab === 'receivables' ? (
        <div className="donut-wrap">
          <div className="donut-box">
            <svg viewBox={`0 0 ${size} ${size}`} className="donut-svg" role="img" aria-label="Collected vs Pending Receivables Donut">
              <circle
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke="#eef2f7"
                strokeWidth={stroke}
              />
              {totalExposure > 0 && (
                <>
                  <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={r}
                    fill="none"
                    stroke="#047857"
                    strokeWidth={activeSlice === 'collected' ? stroke + 3 : stroke}
                    strokeDasharray={`${collectedLen} ${circ}`}
                    strokeDashoffset={0}
                    strokeLinecap={collectedFrac > 0.02 && collectedFrac < 0.99 ? 'round' : 'butt'}
                    transform={`rotate(-90 ${size / 2} ${size / 2})`}
                    className="donut-arc"
                    onMouseEnter={() => setActiveSlice('collected')}
                    onMouseLeave={() => setActiveSlice(null)}
                  />
                  <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={r}
                    fill="none"
                    stroke="#1d4ed8"
                    strokeWidth={activeSlice === 'pending' ? stroke + 3 : stroke}
                    strokeDasharray={`${pendingLen} ${circ}`}
                    strokeDashoffset={-collectedLen}
                    strokeLinecap={pendingFrac > 0.02 && pendingFrac < 0.99 ? 'round' : 'butt'}
                    transform={`rotate(-90 ${size / 2} ${size / 2})`}
                    className="donut-arc"
                    onMouseEnter={() => setActiveSlice('pending')}
                    onMouseLeave={() => setActiveSlice(null)}
                  />
                </>
              )}
            </svg>
            <div className="donut-center">
              <strong style={{ color: activeSlice === 'collected' ? 'var(--green)' : 'var(--brand)' }}>
                {activeSlice === 'collected'
                  ? inr(receivables.collected)
                  : activeSlice === 'pending'
                    ? inr(receivables.pending)
                    : `${receivables.collectionRatePct}%`}
              </strong>
              <small>
                {activeSlice === 'collected'
                  ? 'Collected'
                  : activeSlice === 'pending'
                    ? 'Pending'
                    : 'Collected'}
              </small>
            </div>
          </div>

          <div className="donut-legend">
            <div
              className={`legend-item${activeSlice === 'collected' ? ' active' : ''}`}
              onMouseEnter={() => setActiveSlice('collected')}
              onMouseLeave={() => setActiveSlice(null)}
            >
              <span className="dash-dot green" />
              <div>
                <div className="small muted">Total Collected</div>
                <strong>{inr(receivables.collected)}</strong>
              </div>
            </div>
            <div
              className={`legend-item${activeSlice === 'pending' ? ' active' : ''}`}
              onMouseEnter={() => setActiveSlice('pending')}
              onMouseLeave={() => setActiveSlice(null)}
            >
              <span className="dash-dot blue" />
              <div>
                <div className="small muted">Pending Balance</div>
                <strong>{inr(receivables.pending)}</strong>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="pipeline-bars">
          <div className="pipe-row">
            <div className="pipe-meta">
              <span className="strong">Inventory Stock Status</span>
              <span className="muted">
                {stockHealth.healthy} healthy · {stockHealth.low} low · {stockHealth.outOfStock} empty
              </span>
            </div>
            <div className="stacked-bar">
              {stockHealth.total > 0 ? (
                <>
                  <div
                    className="meter-fill green"
                    style={{ width: `${(stockHealth.healthy / stockHealth.total) * 100}%` }}
                    title={`Healthy: ${stockHealth.healthy}`}
                  />
                  <div
                    className="meter-fill amber"
                    style={{ width: `${(stockHealth.low / stockHealth.total) * 100}%` }}
                    title={`Low: ${stockHealth.low}`}
                  />
                  <div
                    className="meter-fill red"
                    style={{ width: `${(stockHealth.outOfStock / stockHealth.total) * 100}%` }}
                    title={`Out of stock: ${stockHealth.outOfStock}`}
                  />
                </>
              ) : (
                <div className="meter-fill gray" style={{ width: '100%' }} />
              )}
            </div>
          </div>

          <div className="pipe-row">
            <div className="pipe-meta">
              <span className="strong">Open Complaints Priority</span>
              <span className="muted">
                {complaintPriority.critical} critical · {complaintPriority.high} high · {complaintPriority.medium + complaintPriority.low} normal
              </span>
            </div>
            <div className="stacked-bar">
              {complaintPriority.total > 0 ? (
                <>
                  <div
                    className="meter-fill red"
                    style={{ width: `${(complaintPriority.critical / complaintPriority.total) * 100}%` }}
                    title={`Critical: ${complaintPriority.critical}`}
                  />
                  <div
                    className="meter-fill amber"
                    style={{ width: `${(complaintPriority.high / complaintPriority.total) * 100}%` }}
                    title={`High: ${complaintPriority.high}`}
                  />
                  <div
                    className="meter-fill blue"
                    style={{
                      width: `${((complaintPriority.medium + complaintPriority.low) / complaintPriority.total) * 100}%`,
                    }}
                    title={`Medium/Low: ${complaintPriority.medium + complaintPriority.low}`}
                  />
                </>
              ) : (
                <div className="meter-fill green" style={{ width: '100%' }} />
              )}
            </div>
          </div>

          <div className="lead-pill-strip">
            <span className="badge green">Healthy SKUs: {stockHealth.healthy}</span>
            <span className="badge amber">Low Stock: {stockHealth.low}</span>
            <span className="badge red">Critical Tickets: {complaintPriority.critical}</span>
          </div>
        </div>
      )}
    </section>
  );
}
