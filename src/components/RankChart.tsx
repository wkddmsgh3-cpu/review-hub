"use client";
import { useRef, useState } from "react";

type Pt = { date: string; rank: number | null };

/**
 * 키워드 하나의 순위 추이. 1위가 위쪽(축 반전). 50위 밖인 날은 선을 끊어서 표시.
 * 마우스/손가락을 올리면 가장 가까운 날짜의 순위를 보여줌.
 */
export default function RankChart({ points }: { points: Pt[] }) {
  const W = 600, H = 150, L = 34, R = 12, T = 12, B = 22;
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  if (points.length === 0) return <p className="py-6 text-center text-sm text-ink-2">아직 기록이 없어요</p>;

  const ranks = points.map((p) => p.rank).filter((r): r is number => r != null);
  const maxRank = Math.max(10, ...ranks);
  const top = 1, bottom = Math.ceil(maxRank / 10) * 10;
  const x = (i: number) => (points.length === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (points.length - 1));
  const y = (r: number) => T + ((r - top) / (bottom - top)) * (H - T - B);

  const segs: string[] = [];
  let cur = "";
  points.forEach((p, i) => {
    if (p.rank == null) {
      if (cur) segs.push(cur);
      cur = "";
    } else cur += `${cur ? "L" : "M"}${x(i).toFixed(1)},${y(p.rank).toFixed(1)}`;
  });
  if (cur) segs.push(cur);

  const ticks = [1, Math.round(bottom / 2), bottom];

  function onMove(e: React.PointerEvent) {
    const box = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    points.forEach((_, i) => {
      if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    });
    setHover(best);
  }

  const h = hover != null ? points[hover] : null;
  return (
    <div className="relative">
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full touch-none select-none"
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setHover(null)}
        role="img"
        aria-label="일별 순위 추이 그래프"
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth="1" />
            <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--ink-2)">{t}위</text>
          </g>
        ))}
        <text x={L} y={H - 4} fontSize="11" fill="var(--ink-2)">{points[0].date.slice(5)}</text>
        <text x={W - R} y={H - 4} fontSize="11" fill="var(--ink-2)" textAnchor="end">{points[points.length - 1].date.slice(5)}</text>
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="var(--ink-2)" strokeWidth="1" />}
        {segs.map((d, i) => (
          <path key={i} d={d} fill="none" stroke="var(--series-1)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {points.map((p, i) =>
          p.rank != null ? (
            <circle key={i} cx={x(i)} cy={y(p.rank)} r={hover === i ? 5 : 4} fill="var(--series-1)" stroke="var(--card)" strokeWidth="2" />
          ) : null,
        )}
      </svg>
      {h && (
        <div
          className="pointer-events-none absolute top-0 rounded-lg border border-line bg-card px-2.5 py-1.5 text-xs shadow"
          style={{ left: `${(x(hover!) / W) * 100}%`, transform: `translateX(${x(hover!) > W / 2 ? "-105%" : "5%"})` }}
        >
          <p className="text-ink-2">{h.date}</p>
          <p className="font-bold">{h.rank ? `${h.rank}위` : "50위 밖"}</p>
        </div>
      )}
    </div>
  );
}
