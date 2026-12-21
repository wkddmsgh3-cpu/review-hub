"use client";
import { useEffect, useState } from "react";

type Info = { storeName: string; ready: boolean; welcome: string[]; revisit: { days: number; title: string }[] };

/** 매장 QR을 찍으면 열리는 손님 화면 */
export default function JoinPage() {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState("");
  const [agree, setAgree] = useState(false);
  const [consent, setConsent] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const [member, setMember] = useState(false);

  useEffect(() => {
    fetch("/api/join/info")
      .then((r) => r.json())
      .then((d: Info) => {
        setError(new URLSearchParams(location.search).get("error") ?? "");
        setMember(!!localStorage.getItem("dangol_token"));
        setInfo(d);
      })
      .catch(() => setError("잠시 후 다시 시도해주세요"));
  }, []);

  if (!info) return <p className="mt-20 text-center text-ink-2">불러오는 중…</p>;
  const store = info.storeName || "저희 가게";

  return (
    <div className="mx-auto max-w-sm space-y-5 pt-6">
      <div className="text-center">
        <p className="text-sm text-ink-2">{store}</p>
        <h1 className="mt-1 text-2xl font-bold leading-snug">방문 감사합니다!<br />단골 쿠폰 받아가세요</h1>
      </div>

      <div className="card space-y-2 p-4">
        {info.welcome.map((w) => (
          <p key={w} className="flex items-center gap-2 font-semibold"><span aria-hidden>🎁</span>지금 바로: {w}</p>
        ))}
        {info.revisit.map((r) => (
          <p key={r.days} className="flex items-center gap-2 text-sm text-ink-2"><span aria-hidden>🎟</span>{r.days}일 뒤 카카오톡으로: {r.title}</p>
        ))}
        <p className="pt-1 text-xs text-ink-2">전화번호를 입력할 필요 없어요. 카카오 버튼만 누르면 끝!</p>
      </div>

      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="space-y-3 text-sm">
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5 h-5 w-5" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>
            <b>(필수)</b> 개인정보 수집·이용 동의{" "}
            <button type="button" className="text-ink-2 underline" onClick={() => setShowTerms(!showTerms)}>내용 보기</button>
          </span>
        </label>
        {showTerms && (
          <div className="rounded-xl bg-card p-3 text-xs leading-relaxed text-ink-2">
            <p>• 필수 항목: 이름, 전화번호, 카카오 회원번호, 닉네임, 카카오톡 채널 추가 여부, 방문 날짜</p>
            <p>• 선택 항목: 생일</p>
            <p>• 목적: 회원 확인, 방문 확인, 쿠폰 발급과 사용 확인, 재방문·생일 혜택 안내</p>
            <p>• 전화번호는 쿠폰 발송과 재방문 혜택 안내에 써요. 혜택(광고) 메시지는 아래 수신에 동의한 경우에만 보내요.</p>
            <p>• 보관 기간: 회원 탈퇴 시 또는 마지막 방문 후 2년이 지나면 바로 삭제돼요 (쿠폰 화면에서 언제든 탈퇴할 수 있어요)</p>
            <p>• 필수 항목에 동의하지 않을 수 있으며, 이 경우 쿠폰을 받을 수 없어요.</p>
            <p><a className="underline" href="/privacy" target="_blank">개인정보처리방침 전체 보기</a></p>
          </div>
        )}
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5 h-5 w-5" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>
            <b>(선택)</b> {store}의 쿠폰·이벤트 등 혜택(광고) 메시지를 카카오톡으로 받을게요
            <span className="block text-xs text-ink-2">동의해야 재방문 쿠폰을 보내드릴 수 있어요. 언제든 끌 수 있어요.</span>
          </span>
        </label>
      </div>

      <a
        href={agree && info.ready ? `/api/join/start?consent=${consent ? 1 : 0}` : undefined}
        aria-disabled={!agree || !info.ready}
        className={`flex w-full items-center justify-center gap-2 rounded-xl py-4 text-base font-bold ${agree && info.ready ? "" : "pointer-events-none opacity-40"}`}
        style={{ background: "#FEE500", color: "#191919" }}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden><path fill="#191919" d="M12 3C6.5 3 2 6.6 2 11c0 2.8 1.9 5.3 4.7 6.7l-1 3.6c-.1.4.3.6.6.4l4.2-2.8c.5.1 1 .1 1.5.1 5.5 0 10-3.6 10-8S17.5 3 12 3z" /></svg>
        카카오로 1초 만에 쿠폰 받기
      </a>
      {member && (
        <p className="text-center text-sm">
          이미 회원이세요? 위 버튼으로 오늘 방문을 확인하거나 <a className="text-accent underline" href="/join/done">내 쿠폰 보기</a>
        </p>
      )}
      {!info.ready && <p className="text-center text-xs text-ink-2">가게에서 아직 준비 중이에요.</p>}
    </div>
  );
}
