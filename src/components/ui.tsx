"use client";
import { useEffect } from "react";
import { platform } from "@/lib/platforms/meta";

export function PlatformBadge({ id }: { id: string }) {
  const p = platform(id);
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-2">
      <span className="h-2.5 w-2.5 rounded-full" style={{ background: p?.color ?? "#999" }} aria-hidden />
      {p?.short ?? id}
    </span>
  );
}

export function Stars({ value }: { value: number | null }) {
  if (value == null) return <span className="text-xs text-ink-2">별점 없음</span>;
  const n = Math.round(value);
  return (
    <span className="text-sm tracking-tight" aria-label={`별점 ${value}점`}>
      <span className={n <= 2 ? "text-red-500" : "text-amber-500"}>{"★".repeat(n)}</span>
      <span className="text-line">{"★".repeat(Math.max(0, 5 - n))}</span>
    </span>
  );
}

export function PageTitle({ title, sub, right }: { title: string; sub?: string; right?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-bold">{title}</h1>
        {sub && <p className="mt-0.5 text-sm text-ink-2">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

export function Toast({ msg, onDone }: { msg: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(onDone, 2800);
    return () => clearTimeout(t);
  }, [msg, onDone]);
  if (!msg) return null;
  return (
    <div className="fixed bottom-20 md:bottom-6 left-1/2 z-30 -translate-x-1/2 rounded-xl bg-ink px-4 py-2.5 text-sm text-bg shadow-lg">
      {msg}
    </div>
  );
}

export function RankDelta({ now, prev }: { now: number | null; prev: number | null }) {
  if (now && prev) {
    const d = prev - now;
    if (d > 0) return <span className="text-xs font-semibold text-red-500">▲{d}</span>;
    if (d < 0) return <span className="text-xs font-semibold text-blue-500">▼{-d}</span>;
    return <span className="text-xs text-ink-2">-</span>;
  }
  if (now && !prev) return <span className="text-xs font-semibold text-red-500">NEW</span>;
  return null;
}
