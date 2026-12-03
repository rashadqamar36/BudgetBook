"use client";

import { useState } from "react";
import { niceTicks } from "@/domain/money";
import { Tooltip, TooltipRow, useWidth } from "./chart-frame";

export interface ColumnSeries {
  key: string;
  label: string;
  color: string;
  values: number[];
}

const HEIGHT = 200;
const PAD = { top: 8, right: 4, bottom: 24, left: 52 };
const MAX_BAR = 18;
const GAP = 3;

/** Rounded at the data end (4px), square at the baseline. */
function barPath(x: number, y: number, w: number, h: number) {
  const r = Math.min(6, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/**
 * Grouped columns, one group per label. Negative values are drawn as zero-height
 * (spending and income in a month are never negative in practice; refunds net out).
 */
export function ColumnChart({
  labels,
  fullLabels,
  series,
  formatValue,
  formatAxis,
  ariaLabel,
}: {
  labels: string[];
  fullLabels?: string[];
  series: ColumnSeries[];
  formatValue: (v: number) => string;
  formatAxis: (v: number) => string;
  ariaLabel: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(0, ...series.flatMap((s) => s.values));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const band = labels.length ? plotW / labels.length : 0;
  const barW = Math.max(2, Math.min(MAX_BAR, (band * 0.62 - GAP * (series.length - 1)) / series.length));
  const groupW = barW * series.length + GAP * (series.length - 1);
  const y = (v: number) => PAD.top + plotH - (Math.max(0, v) / top) * plotH;
  // Label every month when they fit, otherwise every other one.
  const every = band < 28 ? Math.ceil(28 / Math.max(band, 1)) : 1;

  return (
    <div ref={ref} className="relative w-full" onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={HEIGHT} role="img" aria-label={ariaLabel} className="block select-none">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--chart-axis)" : "var(--chart-grid)"} strokeWidth={1} strokeDasharray={t === 0 ? undefined : "3 4"} shapeRendering="crispEdges" />
              <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                {formatAxis(t)}
              </text>
            </g>
          ))}
          {labels.map((label, i) => {
            const gx = PAD.left + band * i + (band - groupW) / 2;
            return (
              <g key={label + i}>
                {hover === i && <rect x={PAD.left + band * i} y={PAD.top} width={band} height={plotH} className="fill-secondary" opacity={0.9} rx={10} />}
                {series.map((s, si) => {
                  const v = Math.max(0, s.values[i] ?? 0);
                  const h = (v / top) * plotH;
                  return h > 0 ? <path key={s.key} d={barPath(gx + si * (barW + GAP), y(v), barW, h)} fill={s.color} /> : null;
                })}
                {i % every === 0 && (
                  <text x={PAD.left + band * i + band / 2} y={HEIGHT - 6} textAnchor="middle" className="fill-muted-foreground text-[11px]">
                    {label}
                  </text>
                )}
                {/* hit target: the whole band */}
                <rect
                  x={PAD.left + band * i}
                  y={0}
                  width={band}
                  height={HEIGHT}
                  fill="transparent"
                  onPointerEnter={() => setHover(i)}
                  onPointerDown={() => setHover(i)}
                />
              </g>
            );
          })}
        </svg>
      )}
      {hover != null && width > 0 && (
        <Tooltip x={PAD.left + band * hover + band / 2} y={PAD.top} width={width}>
          <div className="mb-1 font-medium">{fullLabels?.[hover] ?? labels[hover]}</div>
          {series.map((s) => (
            <TooltipRow key={s.key} color={s.color} label={s.label} value={formatValue(s.values[hover] ?? 0)} />
          ))}
        </Tooltip>
      )}
    </div>
  );
}
