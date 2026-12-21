"use client";
import { useEffect, useState } from "react";

type Info = { storeName: string; ready: boolean; welcome: string[]; revisit: { days: number; title: string }[]; birthday?: { days: number; title: string }[] };

const KAKAO_ICON = "M12 3C6.5 3 2 6.6 2 11c0 2.8 1.9 5.3 4.7 6.7l-1 3.6c-.1.4.3.6.6.4l4.2-2.8c.5.1 1 .1 1.5.1 5.5 0 10-3.6 10-8S17.5 3 12 3z";

/**
 * 매장 QR을 찍으면 열리는 단골 회원가입 화면.
 * 가입 절차: ① 약관 동의(이 화면) → ② 카카오 로그인 → ③ 가입 완료(첫 방문 쿠폰)
 * 카카오 개인정보 동의항목 심사 때문에 수집 항목·목적·조건을 표로 항상 보여줘요.
 */
export default function JoinPage() {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState("");
  const [agree, setAgree] = useState(false);
  const [phone, setPhone] = useState(false);
  const [birthday, setBirthday] = useState(false);
  const [consent, setConsent] = useState(false);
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
  const all = agree && phone && birthday && consent;
  const setAll = (v: boolean) => {
    setAgree(v);
    setPhone(v);
    setBirthday(v);
    setConsent(v);
  };

  return (
    <div className="mx-auto max-w-sm space-y-5 pt-4">
      <div className="text-center">
        <p className="text-sm text-ink-2">{store}</p>
        <h1 className="mt-1 text-2xl font-bold">단골 회원가입</h1>
        <ol className="mt-3 flex justify-center gap-1.5 text-xs" aria-label="가입 절차">
          <li className="rounded-full bg-ink px-2.5 py-1 text-bg">① 약관 동의</li>
          <li className="rounded-full border border-line px-2.5 py-1 text-ink-2">② 카카오 로그인</li>
          <li className="rounded-full border border-line px-2.5 py-1 text-ink-2">③ 가입 완료</li>
        </ol>
      </div>

      <div className="card space-y-1.5 p-4 text-sm">
        <p className="font-semibold">회원 혜택</p>
        {info.welcome.map((w) => (
          <p key={w}>🎁 가입 즉시: {w}</p>
        ))}
        {info.revisit.map((r) => (
          <p key={r.days} className="text-ink-2">🎟 마지막 방문 {r.days}일 뒤: {r.title} (카카오톡 수신 동의 시)</p>
        ))}
        {(info.birthday ?? []).map((r) => (
          <p key={`b${r.days}`} className="text-ink-2">🎂 생일{r.days ? ` ${r.days}일 전` : " 당일"}: {r.title} (생일·카카오톡 수신 동의 시)</p>
        ))}
      </div>

      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <section className="space-y-2">
        <h2 className="text-sm font-bold">수집하는 개인정보</h2>
        <table className="w-full overflow-hidden rounded-xl border border-line text-left text-xs">
          <thead className="bg-bg">
            <tr>
              <th className="whitespace-nowrap p-2">구분</th>
              <th className="p-2">항목</th>
              <th className="p-2">목적</th>
              <th className="p-2">수집 조건</th>
            </tr>
          </thead>
          <tbody className="bg-card align-top">
            <tr className="border-t border-line">
              <td className="whitespace-nowrap p-2 font-semibold">필수</td>
              <td className="p-2">카카오 회원번호, 닉네임, 카카오톡 채널 추가 여부, 방문 일시</td>
              <td className="p-2">회원 확인, 방문 확인, 쿠폰 발급·사용 확인</td>
              <td className="p-2">회원가입 시</td>
            </tr>
            <tr className="border-t border-line">
              <td className="whitespace-nowrap p-2 font-semibold">선택</td>
              <td className="p-2">휴대폰 번호 (카카오계정 전화번호), 생일 (월·일)</td>
              <td className="p-2">휴대폰 번호: 재방문·생일 쿠폰 카카오톡 발송 / 생일: 생일 쿠폰 발송일 계산</td>
              <td className="p-2">아래 선택 항목에 동의하고, 카카오 동의 화면에서도 동의한 경우에만</td>
            </tr>
          </tbody>
        </table>
        <p className="text-xs text-ink-2">
          보유 기간: 회원 탈퇴 시 또는 마지막 방문 후 2년이 지나면 즉시 파기 ·{" "}
          <a className="underline" href="/privacy" target="_blank">개인정보처리방침</a>
        </p>
      </section>

      <section className="space-y-3 rounded-xl border border-line bg-card p-4 text-sm">
        <label className="flex items-center gap-2 border-b border-line pb-3 font-bold">
          <input type="checkbox" className="h-5 w-5 shrink-0" checked={all} onChange={(e) => setAll(e.target.checked)} />
          전체 동의
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>
            <b>(필수)</b> 개인정보 수집·이용 동의
            <span className="block text-xs text-ink-2">위 표의 필수 항목. 동의하지 않으면 가입할 수 없어요.</span>
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={phone} onChange={(e) => setPhone(e.target.checked)} />
          <span>
            <b>(선택)</b> 휴대폰 번호 수집·이용 동의
            <span className="block text-xs text-ink-2">재방문·생일 쿠폰을 카카오톡으로 받는 데만 써요. 동의하지 않아도 가입과 첫 방문 쿠폰은 그대로 받아요.</span>
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={birthday} onChange={(e) => setBirthday(e.target.checked)} />
          <span>
            <b>(선택)</b> 생일(월·일) 수집·이용 동의
            <span className="block text-xs text-ink-2">생일 쿠폰을 보내는 날짜를 정하는 데만 써요. 태어난 해는 받지 않아요.</span>
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>
            <b>(선택)</b> 혜택(광고) 메시지 카카오톡 수신 동의
            <span className="block text-xs text-ink-2">{store}의 쿠폰·이벤트 소식. 가입 후 쿠폰 화면에서 언제든 끌 수 있어요.</span>
          </span>
        </label>
      </section>

      <a
        href={agree && info.ready ? `/api/join/start?consent=${consent ? 1 : 0}&phone=${phone ? 1 : 0}&birthday=${birthday ? 1 : 0}` : undefined}
        aria-disabled={!agree || !info.ready}
        className={`flex w-full items-center justify-center gap-2 rounded-xl py-4 text-base font-bold ${agree && info.ready ? "" : "pointer-events-none opacity-40"}`}
        style={{ background: "#FEE500", color: "#191919" }}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden><path fill="#191919" d={KAKAO_ICON} /></svg>
        카카오로 회원가입
      </a>
      <p className="text-center text-xs text-ink-2">카카오 계정으로 가입해요. 비밀번호나 번호를 따로 입력하지 않아요.</p>
      {member && (
        <p className="text-center text-sm">
          이미 회원이세요? 위 버튼으로 오늘 방문을 확인하거나 <a className="text-accent underline" href="/join/done">내 쿠폰 보기</a>
        </p>
      )}
      {!info.ready && <p className="text-center text-xs text-ink-2">가게에서 아직 준비 중이에요.</p>}
    </div>
  );
}
