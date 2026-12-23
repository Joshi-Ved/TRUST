"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { cn, compact } from "@/lib/utils";

export interface Point {
  label: string;
  value: number;
  /** Set to mark the point as a problem; shown in words in the tooltip. */
  warning?: string;
  detail?: string;
}

const HEIGHT = 190;

/** Round axis ceiling and three gridlines: 1, 2, 2.5 or 5 times a power of ten. */
function axis(max: number) {
  const raw = Math.max(max, 1e-9) / 3;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw)!;
  return { top: step * 3, ticks: [0, step, step * 2, step * 3] };
}

/**
 * One series over an ordered axis: columns up to 60 points, a line beyond that. Pointer, touch or arrow keys move the
 * readout. `reference` draws a labelled horizontal line.
 */
export function TimeChart({ points, name, reference, format = compact }: { points: Point[]; name: string; reference?: { value: number; label: string }; format?: (n: number) => string }) {
  const [active, setActive] = useState<number | null>(null);
  if (!points.length) return null;
  const { top, ticks } = axis(Math.max(...points.map((p) => p.value), reference?.value ?? 0));
  const y = (v: number) => `${(100 * Math.max(0, v)) / top}%`;
  const line = points.length > 60;
  const x = (i: number) => ((i + 0.5) / points.length) * 100;
  const shown = active === null ? null : points[active];

  const move = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setActive(Math.min(points.length - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * points.length))));
  };
  const key = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    setActive((a) => Math.min(points.length - 1, Math.max(0, a === null ? points.length - 1 : a + step)));
  };

  return (
    <figure className="m-0">
      <div className="flex gap-2">
        <div className="relative w-11 shrink-0 text-right text-xs text-ink-soft" style={{ height: HEIGHT }} aria-hidden>
          {ticks.map((t) => (
            <span key={t} className="num absolute right-0 translate-y-1/2" style={{ bottom: y(t) }}>
              {format(t)}
            </span>
          ))}
        </div>
        <div
          className="relative min-w-0 flex-1 touch-pan-y"
          style={{ height: HEIGHT }}
          tabIndex={0}
          role="group"
          aria-label={`${name}, ${points.length} points. Use the arrow keys to read each one.`}
          onPointerMove={move}
          onPointerDown={move}
          onPointerLeave={() => setActive(null)}
          onBlur={() => setActive(null)}
          onKeyDown={key}
        >
          {ticks.map((t) => (
            <div key={t} className={cn("absolute inset-x-0 border-t", t === 0 ? "border-ink-soft/50" : "border-line/70")} style={{ bottom: y(t) }} />
          ))}
          {line ? (
            <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
              <polyline
                points={points.map((p, i) => `${x(i)},${100 - (100 * Math.max(0, p.value)) / top}`).join(" ")}
                fill="none"
                stroke="rgb(var(--marine))"
                strokeWidth={2}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          ) : (
            <div className="absolute inset-0 flex items-end gap-[2px]">
              {points.map((p, i) => (
                <div key={i} className="flex h-full flex-1 items-end justify-center">
                  <div
                    className={cn("w-full max-w-[24px] rounded-t-[4px]", p.warning ? "bg-bad" : "bg-marine", active !== null && active !== i && "opacity-45")}
                    style={{ height: y(p.value), minHeight: p.value > 0 ? 2 : 0 }}
                  />
                </div>
              ))}
            </div>
          )}
          {reference && (
            <div className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-ink/60" style={{ bottom: y(reference.value) }}>
              <span className="absolute bottom-0.5 left-0 bg-panel/85 px-1 text-xs font-medium">{reference.label}</span>
            </div>
          )}
          {shown && (
            <>
              {line && (
                <>
                  <div className="pointer-events-none absolute inset-y-0 border-l border-ink-soft" style={{ left: `${x(active!)}%` }} />
                  <div className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-panel bg-marine" style={{ left: `${x(active!)}%`, bottom: y(shown.value) }} />
                </>
              )}
              <div
                className={cn("pointer-events-none absolute top-0 z-10 w-max max-w-[230px] rounded border border-line bg-panel px-3 py-2 text-sm shadow-md", x(active!) > 50 && "-translate-x-full")}
                style={{ left: `calc(${x(active!)}% + ${x(active!) > 50 ? -10 : 10}px)` }}
                role="status"
              >
                <div className="num font-bold">{shown.value.toLocaleString("en-US")}</div>
                <div className="text-ink-soft">{shown.label}</div>
                {shown.detail && <div className="line-clamp-2 text-ink-soft">{shown.detail}</div>}
                {shown.warning && <div className="font-medium text-bad">{shown.warning}</div>}
              </div>
            </>
          )}
        </div>
      </div>
      <div className="mt-1.5 flex justify-between pl-[52px] text-xs text-ink-soft" aria-hidden>
        <span>{points[0].label}</span>
        {points.length > 1 && <span>{points[points.length - 1].label}</span>}
      </div>
    </figure>
  );
}

/** One series over named things. Every bar carries its own label and value, so no axis is needed. */
export function BarList({ points, format = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 }) }: { points: Point[]; format?: (n: number) => string }) {
  const max = Math.max(...points.map((p) => p.value), 1e-9);
  return (
    <ul className="space-y-1.5">
      {points.map((p, i) => (
        <li key={i} className="grid grid-cols-[minmax(80px,30%)_1fr] items-center gap-3 text-sm">
          <span className="truncate" title={p.label}>
            {p.label}
          </span>
          <span className="flex items-center gap-2">
            <span className="h-4 rounded-r-[4px] bg-marine" style={{ width: `${(82 * Math.max(0, p.value)) / max}%`, minWidth: 2 }} />
            <span className="num shrink-0">{format(p.value)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
