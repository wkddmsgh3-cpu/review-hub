"use client";
import { useEffect, useState } from "react";

type C = { storeName: string; code: string; title: string; nickname: string; expires: string; usedAt: string | null; status: "ok" | "used" | "expired" };

/** 손님이 카운터에서 보여주는 쿠폰. 직원이 매장 PIN을 넣어 사용 처리 */
export default function CouponPage() {
  const [code, setCode] = useState("");
  const [c, setC] = useState<C | null>(null);
  const [error, setError] = useState("");
  const [staff, setStaff] = useState(false);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);

  const load = (k = code) =>
    fetch(`/api/coupon/${encodeURIComponent(k)}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        setC(d);
      })
      .catch((e) => setError(e.message));

  useEffect(() => {
    // 주소 /coupon?c=ABCD2345 에서 쿠폰 번호를 읽어요
    const k = new URLSearchParams(location.search).get("c") ?? "";
    void load(k).then(() => setCode(k));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function use_(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = await fetch(`/api/coupon/${encodeURIComponent(code)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin }) });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) return setError(d.error);
    setStaff(false);
    setPin("");
    load();
  }

  if (!c) return <p className="mt-24 text-center text-ink-2">{error || "불러오는 중…"}</p>;
  const ok = c.status === "ok";

  return (
    <div className="mx-auto max-w-sm space-y-4 pt-8">
      <div className={`card relative overflow-hidden p-6 text-center ${ok ? "" : "opacity-60"}`} style={ok ? { borderColor: "var(--accent)", borderWidth: 2 } : {}}>
        <p className="text-sm text-ink-2">{c.storeName}</p>
        <p className="mt-3 text-2xl font-bold leading-snug">{c.title}</p>
        <p className="mt-3 text-sm">{c.nickname}님 전용</p>
        <p className="mt-1 font-mono text-lg tracking-widest">{c.code}</p>
        <p className="mt-2 text-xs text-ink-2">{c.expires}까지 사용 가능</p>
        {!ok && (
          <p className="mt-4 rounded-lg bg-ink py-2 font-bold text-bg">
            {c.status === "used" ? `사용 완료 · ${new Date(c.usedAt!).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "기한이 지났어요"}
          </p>
        )}
      </div>

      {ok && !staff && (
        <>
          <p className="text-center text-sm text-ink-2">계산할 때 이 화면을 직원에게 보여주세요</p>
          <button className="btn w-full py-3" onClick={() => setStaff(true)}>직원 확인 (사용 처리)</button>
        </>
      )}
      {ok && staff && (
        <form onSubmit={use_} className="card space-y-3 p-4">
          <p className="text-sm font-semibold">직원용: 매장 PIN을 입력하면 쿠폰이 사용 처리돼요</p>
          <input className="input text-center text-xl tracking-[0.5em]" inputMode="numeric" type="password" autoFocus value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} maxLength={8} />
          <div className="flex gap-2">
            <button type="button" className="btn flex-1" onClick={() => setStaff(false)}>취소</button>
            <button className="btn btn-primary flex-1" disabled={busy || pin.length < 4}>사용 처리</button>
          </div>
        </form>
      )}
      {error && <p className="text-center text-sm text-red-600">{error}</p>}
      <p className="text-center text-sm"><a className="text-accent underline" href="/join/done">내 쿠폰 전체 보기</a></p>
    </div>
  );
}
