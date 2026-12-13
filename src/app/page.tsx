"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, timeAgo, type Review } from "@/lib/client";
import { PlatformBadge, RankDelta, Stars } from "@/components/ui";
import { PLATFORMS } from "@/lib/platforms/meta";

type Dash = {
  storeName: string;
  storeSet: boolean;
  unanswered: number;
  low: number;
  byPlatform: { platform: string; total: number; unanswered: number; avg: number | null }[];
  week: { c: number; avg: number | null };
  ranks: { keyword: string; today: number | null; prev: number | null; checked: number }[];
  recent: Review[];
};

export default function Home() {
  const [d, setD] = useState<Dash | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api<Dash>("/api/dashboard").then(setD).catch((e) => setErr(e.message));
  }, []);

  if (err) return <p className="text-red-500">{err}</p>;
  if (!d) return <p className="text-ink-2">불러오는 중…</p>;

  const empty = !d.byPlatform.length && !d.ranks.length;
  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm text-ink-2">{new Date().toLocaleDateString("ko-KR", { month: "long", day: "numeric", weekday: "long" })}</p>
        <h1 className="text-2xl font-bold">{d.storeName || "내 가게"} 사장님, 안녕하세요</h1>
      </div>

      {empty && (
        <div className="card p-4 space-y-2">
          <p className="font-semibold">시작하기</p>
          <ol className="list-decimal pl-5 text-sm text-ink-2 space-y-1">
            <li className={d.storeSet ? "line-through" : ""}><Link className="text-accent" href="/settings">설정</Link>에서 네이버에 등록된 내 가게 선택</li>
            <li><Link className="text-accent" href="/ranks">순위</Link>에서 추적할 키워드 추가 (예: 서면 국밥)</li>
            <li><Link className="text-accent" href="/connections">연결</Link>에서 배달앱마다 로그인하고 리뷰 페이지 저장</li>
          </ol>
        </div>
      )}

      <div className="grid grid-cols-3 gap-3">
        <Link href="/reviews" className="card p-4">
          <p className="text-xs text-ink-2">답글 안 단 리뷰</p>
          <p className="mt-1 text-3xl font-bold tabular-nums">{d.unanswered}</p>
        </Link>
        <Link href="/reviews" className="card p-4">
          <p className="text-xs text-ink-2">그중 별점 3점 이하</p>
          <p className={`mt-1 text-3xl font-bold tabular-nums ${d.low ? "text-red-500" : ""}`}>{d.low}</p>
        </Link>
        <div className="card p-4">
          <p className="text-xs text-ink-2">최근 7일 평균 별점</p>
          <p className="mt-1 text-3xl font-bold tabular-nums">{d.week.avg ?? "-"}</p>
          <p className="text-xs text-ink-2">리뷰 {d.week.c}개</p>
        </div>
      </div>

      <section className="card p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-bold">오늘 네이버 순위</h2>
          <Link href="/ranks" className="text-sm text-accent">전체 보기</Link>
        </div>
        {d.ranks.length === 0 ? (
          <p className="text-sm text-ink-2">등록된 키워드가 없어요.</p>
        ) : (
          <ul className="divide-y divide-line">
            {d.ranks.map((r) => (
              <li key={r.keyword} className="flex items-center justify-between py-2">
                <span>{r.keyword}</span>
                <span className="flex items-center gap-2">
                  <RankDelta now={r.today} prev={r.prev} />
                  <span className="font-bold tabular-nums">
                    {!r.checked ? "확인 전" : r.today ? `${r.today}위` : "50위 밖"}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card p-4">
        <h2 className="mb-2 font-bold">플랫폼별 현황</h2>
        <table className="w-full text-sm">
          <thead className="text-xs text-ink-2">
            <tr><th className="py-1 text-left font-normal">플랫폼</th><th className="text-right font-normal">리뷰</th><th className="text-right font-normal">미답변</th><th className="text-right font-normal">평균 별점</th></tr>
          </thead>
          <tbody>
            {PLATFORMS.map((p) => {
              const b = d.byPlatform.find((x) => x.platform === p.id);
              return (
                <tr key={p.id} className="border-t border-line">
                  <td className="py-2"><PlatformBadge id={p.id} /></td>
                  <td className="text-right tabular-nums">{b?.total ?? "-"}</td>
                  <td className={`text-right tabular-nums ${b?.unanswered ? "font-bold" : ""}`}>{b?.unanswered ?? "-"}</td>
                  <td className="text-right tabular-nums">{b?.avg != null ? Number(b.avg).toFixed(1) : "-"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {d.recent.length > 0 && (
        <section className="card p-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-bold">최근 리뷰</h2>
            <Link href="/reviews" className="text-sm text-accent">전체 보기</Link>
          </div>
          <ul className="divide-y divide-line">
            {d.recent.map((r) => (
              <li key={r.id} className="py-2.5">
                <div className="flex items-center gap-2">
                  <PlatformBadge id={r.platform} />
                  <Stars value={r.rating} />
                  <span className="ml-auto text-xs text-ink-2">{timeAgo(r.created_at)}</span>
                </div>
                <p className="mt-1 line-clamp-2 text-sm">{r.content}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
