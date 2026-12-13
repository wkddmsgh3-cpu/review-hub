"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";
import { PageTitle, RankDelta, Toast } from "@/components/ui";
import RankChart from "@/components/RankChart";

type Hist = { date: string; rank: number | null; top: { rank: number; name: string }[] | null; error: string | null };
type Kw = { id: number; keyword: string; history: Hist[] };

export default function RanksPage() {
  const [kws, setKws] = useState<Kw[] | null>(null);
  const [days, setDays] = useState(30);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [storeSet, setStoreSet] = useState(true);
  const [open, setOpen] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const clearToast = useCallback(() => setToast(null), []);

  const load = useCallback(() => {
    api<{ keywords: Kw[] }>(`/api/ranks?days=${days}`).then((d) => setKws(d.keywords)).catch((e) => setToast(e.message));
  }, [days]);
  useEffect(() => {
    load();
    api<{ naverPlaceId: string }>("/api/settings").then((s) => setStoreSet(!!s.naverPlaceId));
  }, [load]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim()) return;
    setBusy(true);
    try {
      const r = await api<{ check: { rank?: number | null; error?: string } }>("/api/keywords", { method: "POST", json: { keyword: input } });
      setInput("");
      setToast(r.check.error ? `추가했어요. 순위 확인 실패: ${r.check.error}` : r.check.rank ? `현재 ${r.check.rank}위예요` : "현재 50위 밖이에요");
      load();
    } catch (e) {
      setToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: number, keyword: string) {
    if (!confirm(`'${keyword}' 키워드와 기록을 삭제할까요?`)) return;
    await api(`/api/keywords?id=${id}`, { method: "DELETE" });
    load();
  }

  async function checkNow(send: boolean) {
    setBusy(true);
    try {
      const r = await api<{ sent: boolean }>("/api/ranks/check", { method: "POST", json: { send } });
      setToast(send ? (r.sent ? "순위 확인 후 텔레그램으로 보냈어요" : "순위는 확인했지만 알림 설정이 없어요") : "순위를 새로 확인했어요");
      load();
    } catch (e) {
      setToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageTitle
        title="네이버 순위"
        sub="네이버 플레이스 검색에서 내 가게 순위 (광고 제외, 50위까지)"
        right={<button className="btn" disabled={busy} onClick={() => checkNow(false)}>{busy ? "확인 중…" : "지금 확인"}</button>}
      />
      {!storeSet && (
        <div className="mb-3 rounded-xl bg-amber-100 px-3 py-2 text-sm text-amber-900">
          먼저 <Link href="/settings" className="font-semibold underline">설정</Link>에서 내 가게를 선택해주세요. 순위는 가게 위치 기준으로 검색해요.
        </div>
      )}
      <form onSubmit={add} className="mb-4 flex gap-2">
        <input className="input" placeholder="키워드 추가 (예: 서면 국밥, 전포동 맛집)" value={input} onChange={(e) => setInput(e.target.value)} />
        <button className="btn btn-primary" disabled={busy}>추가</button>
      </form>

      <div className="mb-3 flex gap-2">
        {[7, 30, 90].map((d) => (
          <button key={d} className="chip" data-on={days === d} onClick={() => setDays(d)}>{d}일</button>
        ))}
      </div>

      {!kws ? (
        <p className="text-ink-2">불러오는 중…</p>
      ) : kws.length === 0 ? (
        <p className="card p-6 text-center text-sm text-ink-2">추적할 키워드를 추가해주세요. 매일 정해진 시간에 자동으로 확인해요.</p>
      ) : (
        <ul className="space-y-3">
          {kws.map((k) => {
            const last = k.history[k.history.length - 1];
            const prev = k.history[k.history.length - 2];
            return (
              <li key={k.id} className="card p-4">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-bold">{k.keyword}</p>
                    <p className="text-xs text-ink-2">{last ? `${last.date} 확인` : "확인 전"}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-2xl font-bold tabular-nums">{last?.error ? "실패" : last?.rank ? `${last.rank}위` : last ? "50위 밖" : "-"}</p>
                    <RankDelta now={last?.rank ?? null} prev={prev?.rank ?? null} />
                  </div>
                </div>
                {last?.error && <p className="mt-1 text-xs text-red-500">{last.error}</p>}
                <div className="mt-2">
                  <RankChart points={k.history.map((h) => ({ date: h.date, rank: h.rank }))} />
                </div>
                <div className="mt-2 flex items-center justify-between text-sm">
                  <button className="text-accent" onClick={() => setOpen(open === k.id ? null : k.id)}>
                    {open === k.id ? "접기" : "날짜별 기록 · 상위 5곳"}
                  </button>
                  <button className="text-ink-2" onClick={() => remove(k.id, k.keyword)}>삭제</button>
                </div>
                {open === k.id && (
                  <div className="mt-2 space-y-3">
                    {last?.top && (
                      <div>
                        <p className="mb-1 text-xs font-semibold text-ink-2">오늘 상위 5곳</p>
                        <ol className="text-sm">
                          {last.top.map((t) => <li key={t.rank}>{t.rank}. {t.name}</li>)}
                        </ol>
                      </div>
                    )}
                    <table className="w-full text-sm">
                      <thead className="text-xs text-ink-2"><tr><th className="text-left font-normal">날짜</th><th className="text-right font-normal">순위</th></tr></thead>
                      <tbody>
                        {[...k.history].reverse().map((h) => (
                          <tr key={h.date} className="border-t border-line">
                            <td className="py-1">{h.date}</td>
                            <td className="text-right tabular-nums">{h.error ? "실패" : h.rank ? `${h.rank}위` : "50위 밖"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Toast msg={toast} onDone={clearToast} />
    </div>
  );
}
