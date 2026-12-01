"use client";

import { useState } from "react";
import { niceTicks } from "@/domain/money";
import { Tooltip, TooltipRow, useWidth } from "./chart-frame";

export interface LineSeries {
  key: string;
  label: string;
  color: string;
  values: number[];
  /** Soft wash under the line (the main series only) */
  area?: boolean;
}

const HEIGHT = 190;
const PAD = { top: 10, right: 12, bottom: 24, left: 52 };

/**
 * Lines over a shared day index (x = 0..n-1). Used for running totals, so a
 * series may be shorter than the axis (the current period stops at today).
 */
export function LineChart({
  length,
  series,
  xLabel,
  formatValue,
  formatAxis,
  ariaLabel,
}: {
  length: number;
  series: LineSeries[];
  xLabel: (index: number) => string;
  formatValue: (v: number) => string;
  formatAxis: (v: number) => string;
  ariaLabel: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const all = series.flatMap((s) => s.values);
  const max = Math.max(0, ...all);
  const min = Math.min(0, ...all);
  // below zero too (net worth or savings can be negative), with a tick at 0
  const below = min < 0 ? niceTicks(-min).map((t) => -t).filter((t) => t < 0).reverse() : [];
  const ticks = [...below, ...niceTicks(max)];
  const top = ticks[ticks.length - 1] || 1;
  const bottom = below[0] ?? 0;
  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const n = Math.max(length, 2);
  const x = (i: number) => PAD.left + (i / (n - 1)) * plotW;
  const y = (v: number) => PAD.top + plotH - ((Math.max(bottom, v) - bottom) / (top - bottom)) * plotH;
  const path = (vals: number[]) => vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const xTicks = [0, Math.round((n - 1) / 2), n - 1];

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - box.left - PAD.left) / Math.max(plotW, 1)) * (n - 1));
    setHover(Math.min(n - 1, Math.max(0, i)));
  };

  return (
    <div ref={ref} className="relative w-full">
      {width > 0 && (
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={ariaLabel}
          className="block touch-pan-y select-none"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--chart-axis)" : "var(--chart-grid)"} strokeWidth={1} shapeRendering="crispEdges" />
              <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                {formatAxis(t)}
              </text>
            </g>
          ))}
          {xTicks.map((i, k) => (
            <text key={i} x={x(i)} y={HEIGHT - 6} textAnchor={k === 0 ? "start" : k === 2 ? "end" : "middle"} className="fill-muted-foreground text-[11px]">
              {xLabel(i)}
            </text>
          ))}
          {series.map((s) =>
            s.area && s.values.length > 1 ? (
              <path
                key={`${s.key}-area`}
                d={`${path(s.values)}L${x(s.values.length - 1)},${y(0)}L${x(0)},${y(0)}Z`}
                fill={s.color}
                opacity={0.1}
              />
            ) : null,
          )}
          {series.map((s) => (
            <path key={s.key} d={path(s.values)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {/* end dots on the latest value of each line */}
          {series.map((s) =>
            s.values.length ? (
              <circle key={`${s.key}-end`} cx={x(s.values.length - 1)} cy={y(s.values[s.values.length - 1])} r={4} fill={s.color} stroke="var(--card)" strokeWidth={2} />
            ) : null,
          )}
          {hover != null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + plotH} stroke="var(--chart-axis)" strokeWidth={1} />
              {series.map((s) =>
                hover < s.values.length ? (
                  <circle key={s.key} cx={x(hover)} cy={y(s.values[hover])} r={4} fill={s.color} stroke="var(--card)" strokeWidth={2} />
                ) : null,
              )}
            </g>
          )}
        </svg>
      )}
      {hover != null && width > 0 && (
        <Tooltip x={x(hover)} y={PAD.top} width={width}>
          <div className="mb-1 font-medium">{xLabel(hover)}</div>
          {series.map((s) => (
            <TooltipRow key={s.key} color={s.color} label={s.label} value={hover < s.values.length ? formatValue(s.values[hover]) : "–"} />
          ))}
        </Tooltip>
      )}
    </div>
  );
}
