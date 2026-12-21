"use client";
import { useEffect, useState } from "react";

type Me = {
  storeName: string;
  channelId: string;
  nickname: string;
  visitCount: number;
  channelFriend: boolean;
  consent: boolean;
  coupons: { code: string; title: string; expires: string; status: "ok" | "used" | "expired" }[];
};

/** 카카오 로그인 뒤 손님이 보는 화면: 방문 확인, 채널 추가, 내 쿠폰 */
export default function JoinDone() {
  const [t, setT] = useState("");
  const [flag, setFlag] = useState<"new" | "again" | "">("");
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState("");
  const [gone, setGone] = useState(false);

  function load(token: string) {
    return fetch(`/api/join/me?t=${encodeURIComponent(token)}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        setMe(d);
      })
      .catch((e) => {
        localStorage.removeItem("dangol_token");
        setError(e.message);
      });
  }

  useEffect(() => {
    const sp = new URLSearchParams(location.search);
    const token = sp.get("t") || localStorage.getItem("dangol_token") || "";
    const f = sp.get("new") ? "new" : sp.get("again") ? "again" : "";
    if (sp.get("preview")) {
      // 사장님용 미리보기 (카카오 심사에 첨부할 가입 완료 화면). 실제 회원 정보는 쓰지 않아요
      fetch("/api/join/info")
        .then((r) => r.json())
        .then((d: { storeName: string; channelId: string; welcome: string[] }) => {
          setFlag("new");
          setMe({
            storeName: d.storeName,
            channelId: d.channelId,
            nickname: "홍길동",
            visitCount: 1,
            channelFriend: false,
            consent: true,
            coupons: d.welcome.map((title, i) => ({ code: `PREVIEW${i}`, title, expires: "가입일로부터 30일", status: "ok" as const })),
          });
        });
      return;
    }
    if (!token) {
      void Promise.resolve().then(() => setError("QR을 다시 찍어주세요"));
      return;
    }
    localStorage.setItem("dangol_token", token);
    history.replaceState(null, "", "/join/done");
    void load(token).then(() => {
      setT(token);
      setFlag(f);
    });
  }, []);

  async function act(action: "consent-on" | "consent-off" | "delete") {
    if (action === "delete" && !confirm("탈퇴하면 방문 기록과 쿠폰이 모두 삭제돼요. 탈퇴할까요?")) return;
    const r = await fetch("/api/join/me", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ t, action }) });
    if (!r.ok) return setError((await r.json()).error);
    if (action === "delete") {
      localStorage.removeItem("dangol_token");
      setGone(true);
    } else load(t);
  }

  if (gone) return <p className="mt-24 text-center">탈퇴했어요. 그동안 감사했습니다.</p>;
  if (error) return <p className="mt-24 text-center text-ink-2">{error}</p>;
  if (!me) return <p className="mt-24 text-center text-ink-2">불러오는 중…</p>;

  const open = me.coupons.filter((c) => c.status === "ok");
  const past = me.coupons.filter((c) => c.status !== "ok");
  const store = me.storeName || "저희 가게";

  return (
    <div className="mx-auto max-w-sm space-y-4 pt-6">
      <div className="text-center">
        {flag === "new" && (
          <ol className="mb-3 flex justify-center gap-1.5 text-xs" aria-label="가입 절차">
            <li className="rounded-full border border-line px-2.5 py-1 text-ink-2">① 약관 동의</li>
            <li className="rounded-full border border-line px-2.5 py-1 text-ink-2">② 카카오 로그인</li>
            <li className="rounded-full bg-ink px-2.5 py-1 text-bg">③ 가입 완료</li>
          </ol>
        )}
        <p className="text-4xl" aria-hidden>{flag === "new" ? "🎉" : "😊"}</p>
        <h1 className="mt-2 text-xl font-bold">
          {flag === "new" ? `${me.nickname}님, 단골 회원가입 완료!` : flag === "again" ? "오늘 방문은 이미 확인됐어요" : `${me.nickname}님, 반가워요!`}
        </h1>
        <p className="mt-1 text-sm text-ink-2">{store} 방문 {me.visitCount}번째</p>
      </div>

      {!me.channelFriend && me.channelId && (
        <a
          href={`https://pf.kakao.com/${me.channelId}/friend`}
          className="flex w-full items-center justify-center rounded-xl py-3.5 font-bold"
          style={{ background: "#FEE500", color: "#191919" }}
        >
          카카오톡 채널 추가하기 (쿠폰 알림 받기)
        </a>
      )}

      <section className="space-y-2">
        <h2 className="font-bold">사용할 수 있는 쿠폰 {open.length}장</h2>
        {open.length === 0 && <p className="text-sm text-ink-2">지금은 없어요. 다음 방문 뒤 카카오톡으로 보내드릴게요!</p>}
        {open.map((c) => (
          <a key={c.code} href={`/coupon?c=${c.code}`} className="card block border-2 border-dashed p-4" style={{ borderColor: "var(--accent)" }}>
            <p className="font-bold">{c.title}</p>
            <p className="mt-1 text-xs text-ink-2">{c.expires}까지 · 눌러서 직원에게 보여주세요</p>
          </a>
        ))}
        {past.length > 0 && (
          <details className="text-sm text-ink-2">
            <summary className="cursor-pointer">지난 쿠폰 {past.length}장</summary>
            <ul className="mt-2 space-y-1">
              {past.map((c) => (
                <li key={c.code}>{c.title} · {c.status === "used" ? "사용함" : "기한 지남"}</li>
              ))}
            </ul>
          </details>
        )}
      </section>

      <section className="card space-y-2 p-4 text-sm">
        <p>
          혜택 메시지 수신: <b>{me.consent ? "받는 중" : "꺼짐"}</b>
        </p>
        <div className="flex gap-2">
          {me.consent ? (
            <button className="btn" onClick={() => act("consent-off")}>그만 받기</button>
          ) : (
            <button className="btn" onClick={() => act("consent-on")}>(광고) 혜택 메시지 받기</button>
          )}
          <button className="btn text-red-600" onClick={() => act("delete")}>회원 탈퇴</button>
        </div>
      </section>
    </div>
  );
}
