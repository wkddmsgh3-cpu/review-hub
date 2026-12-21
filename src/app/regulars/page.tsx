"use client";
import { useCallback, useEffect, useState } from "react";
import { api, timeAgo } from "@/lib/client";
import { PageTitle, Toast } from "@/components/ui";

type Rule = { id?: number; kind: "welcome" | "revisit" | "birthday"; days: number; title: string; message: string; valid_days: number; enabled: number };
type Data = {
  joinUrl: string;
  qrSvg: string;
  storeName: string;
  stats: Record<"members" | "consent" | "friends" | "todayVisits" | "visits30" | "revisitors" | "issued30" | "used30" | "sent30", number>;
  customers: { id: number; nickname: string; phone: string; visits: number; lastVisit: string; firstVisit: string; friend: boolean; consent: boolean; openCoupons: number; birthday: string }[];
  recent: { id: number; code: string; nickname: string; title: string; issued_at: string; expires_at: string; used_at: string | null; send_status: string; send_error: string | null; status: string }[];
  rules: Rule[];
  upcoming: { kind: string; days: number; title: string; due: number }[];
  sendWindow: boolean;
  setup: {
    kakaoRestKey: boolean;
    kakaoChannelId: string;
    couponPin: string;
    solapiApiKey: string;
    solapiApiSecret: string;
    solapiPfId: string;
    solapiFrom: string;
    regularsAutoSend: string;
    kakaoScopeChannel: string;
    kakaoScopePhone: string;
    kakaoScopeBirthday: string;
    privacyOwner: string;
    privacyContact: string;
    privacyHosting: string;
    solapiReady: boolean;
    callbackUrl: string;
    origin: string;
  };
};

const SEND_LABEL: Record<string, string> = { none: "화면에서 받음", pending: "보내는 중", sent: "카톡 발송", failed: "발송 실패", skipped: "건너뜀" };

export default function RegularsPage() {
  const [d, setD] = useState<Data | null>(null);
  const [rules, setRules] = useState<Rule[]>([]);
  const [setup, setSetup] = useState<Data["setup"] | null>(null);
  const [code, setCode] = useState("");
  const [q, setQ] = useState("");
  const [testPhone, setTestPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const clearToast = useCallback(() => setToast(null), []);

  const load = useCallback(
    () =>
      api<Data>("/api/regulars")
        .then((x) => {
          setD(x);
          setRules(x.rules);
          setSetup(x.setup);
        })
        .catch((e: Error) => setToast(e.message)),
    [],
  );
  useEffect(() => {
    api<Data>("/api/regulars")
      .then((x) => {
        setD(x);
        setRules(x.rules);
        setSetup(x.setup);
      })
      .catch((e: Error) => setToast(e.message));
  }, []);

  async function post<T>(body: Record<string, unknown>, ok?: string) {
    setBusy(true);
    try {
      const r = await api<T>("/api/regulars", { method: "POST", json: body });
      if (ok) setToast(ok);
      await load();
      return r;
    } catch (e) {
      setToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!d || !setup) return <p className="text-ink-2">불러오는 중…</p>;
  const st = d.stats;
  const ready = setup.kakaoRestKey && !!setup.kakaoChannelId && !!setup.couponPin;
  const list = d.customers.filter((c) => !q || (c.nickname ?? "").includes(q) || c.phone.endsWith(q));
  const sf = (k: keyof Data["setup"]) => ({ value: String(setup[k] ?? ""), onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSetup({ ...setup, [k]: e.target.value }) });
  const setRule = (i: number, patch: Partial<Rule>) => setRules(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <div className="space-y-4">
      <PageTitle title="단골" sub="QR 체크인 · 카카오톡 채널 · 재방문 쿠폰" />

      {!ready && (
        <div className="card border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          처음이라면 맨 아래 <b>준비하기</b>를 먼저 끝내주세요. (카카오 앱 설정, 채널 ID, 쿠폰 PIN)
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["단골 회원", st.members, `채널 친구 ${st.friends} · 수신동의 ${st.consent}`],
          ["오늘 방문", st.todayVisits, `최근 30일 ${st.visits30}회`],
          ["2번 이상 방문", st.revisitors, st.members ? `회원의 ${Math.round((st.revisitors / st.members) * 100)}%` : ""],
          ["30일 쿠폰 사용", st.used30, `발급 ${st.issued30} · 카톡 ${st.sent30}`],
        ].map(([label, v, sub]) => (
          <div key={label as string} className="card p-4">
            <p className="text-xs text-ink-2">{label}</p>
            <p className="mt-1 text-3xl font-bold tabular-nums">{v}</p>
            <p className="text-xs text-ink-2">{sub}</p>
          </div>
        ))}
      </div>

      <section className="card space-y-2 p-4">
        <h2 className="font-bold">쿠폰 사용 처리</h2>
        <p className="text-sm text-ink-2">손님 쿠폰 화면의 8자리 번호를 넣어요. (손님 폰에서 PIN으로 처리해도 돼요)</p>
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await post<{ title: string }>({ action: "redeem", code });
            if (r) {
              setToast(`사용 처리했어요: ${r.title}`);
              setCode("");
            }
          }}
        >
          <input className="input font-mono uppercase tracking-widest" placeholder="ABCD2345" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={8} />
          <button className="btn btn-primary" disabled={busy || code.length < 8}>사용</button>
        </form>
      </section>

      <section className="card flex flex-col gap-4 p-4 sm:flex-row">
        <div className="mx-auto w-40 shrink-0 rounded-xl bg-white p-2" dangerouslySetInnerHTML={{ __html: d.qrSvg }} />
        <div className="min-w-0 space-y-2">
          <h2 className="font-bold">매장 QR</h2>
          <p className="text-sm text-ink-2">테이블이나 카운터에 붙여두세요. 손님이 찍으면 카카오로 참여하고, 첫 방문 쿠폰을 받고, 채널을 추가해요.</p>
          <code className="block break-all rounded bg-bg px-2 py-1 text-xs">{d.joinUrl}</code>
          {/localhost|127\.0\.0\.1|^http:\/\/(10|192\.168)\./.test(d.joinUrl) && (
            <p className="text-xs text-amber-700">지금 주소는 가게 밖에서 안 열려요. 서버에 설치한 https 주소로 접속해서 QR을 만들어주세요.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <a className="btn btn-primary" href="/regulars/poster" target="_blank">포스터 인쇄</a>
            <a className="btn" href="/join" target="_blank">손님 화면 미리보기</a>
          </div>
        </div>
      </section>

      <section className="card space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-bold">재방문 쿠폰 자동 발송</h2>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={setup.regularsAutoSend === "1"}
              disabled={!setup.solapiReady}
              onChange={(e) => post({ action: "save-settings", patch: { regularsAutoSend: e.target.checked ? "1" : "" } }, e.target.checked ? "자동 발송을 켰어요" : "자동 발송을 껐어요")}
            />
            {setup.regularsAutoSend === "1" ? "켜짐" : "꺼짐"}
          </label>
        </div>
        {!setup.solapiReady && <p className="text-sm text-ink-2">아래 준비하기에서 솔라피를 연결하면 켤 수 있어요.</p>}
        <ul className="text-sm">
          {d.upcoming.map((u) => (
            <li key={`${u.kind}-${u.days}`} className="flex justify-between border-b border-line py-1.5 last:border-0">
              <span>{u.kind === "birthday" ? `생일 ${u.days ? `${u.days}일 전` : "당일"}` : `${u.days}일째 미방문`} · {u.title}</span>
              <span className="font-semibold tabular-nums">지금 보낼 대상 {u.due}명</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-ink-2">
          혜택 수신에 동의하고 우리 채널을 추가한 손님에게만 가요. 광고 메시지 규정에 따라 <b>오전 9시~오후 8시</b>에만 15분마다 보내요.
          {d.sendWindow ? "" : " (지금은 발송 시간이 아니에요)"}
        </p>
        <button
          className="btn"
          disabled={busy || !setup.solapiReady || !d.sendWindow}
          onClick={async () => {
            const r = await post<{ issued: number; sent: number; failed: number; reason: string }>({ action: "run-now" });
            if (r) setToast(r.reason || `발급 ${r.issued}장 · 접수 ${r.sent}건${r.failed ? ` · 실패 ${r.failed}건` : ""}`);
          }}
        >
          지금 바로 보내기
        </button>
      </section>

      <section className="card space-y-3 p-4">
        <h2 className="font-bold">쿠폰 규칙</h2>
        <p className="text-sm text-ink-2">
          메시지에 <code>{"{이름}"}</code>(카카오 닉네임), <code>{"{가게}"}</code>를 넣을 수 있어요. 쿠폰 이름과 사용 기한, &apos;쿠폰 보기&apos; 버튼은 자동으로 붙어요.
        </p>
        {rules.map((r, i) => (
          <div key={r.id ?? `new-${i}`} className="space-y-2 rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={!!r.enabled} onChange={(e) => setRule(i, { enabled: e.target.checked ? 1 : 0 })} /> 사용
              </label>
              {r.kind === "welcome" ? (
                <span className="font-semibold">첫 참여 즉시 (화면에 바로 지급)</span>
              ) : r.kind === "birthday" ? (
                <span className="flex items-center gap-1">
                  🎂 생일
                  <input type="number" min={0} max={30} className="input py-1" style={{ width: 72 }} value={r.days} onChange={(e) => setRule(i, { days: Number(e.target.value) })} />
                  일 전에 카톡 발송 (0이면 당일)
                </span>
              ) : (
                <span className="flex items-center gap-1">
                  마지막 방문
                  <input type="number" min={1} max={365} className="input py-1" style={{ width: 72 }} value={r.days} onChange={(e) => setRule(i, { days: Number(e.target.value) })} />
                  일 뒤까지 안 오면 카톡 발송
                </span>
              )}
              <span className="flex items-center gap-1">
                · 사용 기한
                <input type="number" min={1} max={365} className="input py-1" style={{ width: 72 }} value={r.valid_days} onChange={(e) => setRule(i, { valid_days: Number(e.target.value) })} />일
              </span>
            </div>
            <input className="input" placeholder="쿠폰 이름 (예: 아메리카노 1잔 무료)" value={r.title} onChange={(e) => setRule(i, { title: e.target.value })} />
            {r.kind !== "welcome" && (
              <textarea className="input min-h-20" placeholder="카톡 메시지" value={r.message} onChange={(e) => setRule(i, { message: e.target.value })} />
            )}
            <button className="text-xs text-red-600 underline" onClick={() => setRules(rules.filter((_, j) => j !== i))}>삭제</button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <button className="btn" onClick={() => setRules([...rules, { kind: "revisit", days: 21, title: "", message: "{이름}님, {가게}입니다!", valid_days: 14, enabled: 1 }])}>재방문 쿠폰 추가</button>
          {!rules.some((r) => r.kind === "birthday") && (
            <button className="btn" onClick={() => setRules([...rules, { kind: "birthday", days: 3, title: "", message: "{이름}님, 곧 생일이시죠? 🎂\n{가게}에서 생일 축하 쿠폰을 드려요!", valid_days: 14, enabled: 1 }])}>생일 쿠폰 추가</button>
          )}
          {!rules.some((r) => r.kind === "welcome") && (
            <button className="btn" onClick={() => setRules([{ kind: "welcome", days: 0, title: "", message: "", valid_days: 30, enabled: 1 }, ...rules])}>첫 방문 쿠폰 추가</button>
          )}
          <button className="btn btn-primary" disabled={busy} onClick={() => post({ action: "save-rules", rules }, "쿠폰 규칙을 저장했어요")}>저장</button>
        </div>
      </section>

      <section className="card p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="font-bold">단골 손님 {d.customers.length}명</h2>
          <input className="input py-1.5 text-sm" style={{ width: 160 }} placeholder="닉네임·번호 끝 4자리" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {list.length === 0 ? (
          <p className="text-sm text-ink-2">아직 없어요. QR을 붙이고 손님이 찍으면 여기에 쌓여요.</p>
        ) : (
          <ul className="divide-y divide-line">
            {list.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p className="truncate font-semibold">
                    {c.nickname} <span className="text-xs font-normal text-ink-2">{c.phone}</span>
                  </p>
                  <p className="text-xs text-ink-2">
                    마지막 방문 {c.lastVisit} · 첫 방문 {timeAgo(c.firstVisit)}
                    {c.friend ? " · 채널친구" : ""}
                    {c.consent ? " · 수신동의" : ""}
                    {c.openCoupons ? ` · 쿠폰 ${c.openCoupons}장` : ""}
                    {c.birthday ? ` · 생일 ${c.birthday}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-lg font-bold tabular-nums">{c.visits}회</span>
                  <button
                    className="text-xs text-ink-2 underline"
                    onClick={() => confirm(`${c.nickname}님 기록을 삭제할까요?`) && post({ action: "delete-customer", id: c.id }, "삭제했어요")}
                  >
                    삭제
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <details className="card p-4">
        <summary className="cursor-pointer font-bold">쿠폰 발급·발송 기록</summary>
        <ul className="mt-2 divide-y divide-line text-sm">
          {d.recent.length === 0 && <li className="py-2 text-ink-2">아직 없어요</li>}
          {d.recent.map((k) => (
            <li key={k.id} className="py-2">
              <p>
                <b>{k.nickname}</b> · {k.title}
              </p>
              <p className="text-xs text-ink-2">
                {timeAgo(k.issued_at)} · {SEND_LABEL[k.send_status] ?? k.send_status}
                {k.send_error ? ` (${k.send_error})` : ""} · {k.status === "used" ? "사용함" : k.status === "expired" ? "기한 지남" : `${k.expires_at}까지`} · {k.code}
              </p>
            </li>
          ))}
        </ul>
      </details>

      <details className="card p-4" open={!ready}>
        <summary className="cursor-pointer font-bold">준비하기 (처음 한 번)</summary>
        <div className="mt-3 space-y-5 text-sm">
          <div className="space-y-2">
            <h3 className="font-semibold">1. 카카오톡 채널과 카카오 로그인</h3>
            <ol className="list-decimal space-y-1.5 pl-5 text-ink-2">
              <li>
                <a className="text-accent underline" href="https://business.kakao.com" target="_blank" rel="noreferrer">카카오비즈니스</a>에서 가게 카카오톡 채널을 만들고 <b>비즈니스 채널</b>로 신청해요 (사업자등록증, 심사 3~5일)
              </li>
              <li>설정 메뉴의 카카오톡 알림에서 만든 카카오 개발자 앱을 그대로 써요. <b>[앱] → [일반] → [비즈니스 정보] → [사업자 정보 등록]</b>으로 <b>비즈 앱</b>으로 바꿔요 (채널과 같은 사업자 정보로)</li>
              <li><b>[앱] → [추가 기능 신청]</b>에서 &apos;카카오톡 채널 연결&apos;과 &apos;개인정보 동의항목&apos;(전화번호·생일, 둘 다 선택 동의)을 각각 신청해요 (심사 3~5일)</li>
              <li>채널 연결이 승인되면 <b>[카카오 로그인] → [동의항목] → [대표 채널]</b>에서 가게 채널을 지정해요 (그래야 동의 화면에 &apos;채널 추가&apos;가 같이 나와요)</li>
              <li>
                <b>[카카오 로그인] → [동의항목]</b>에서 닉네임, <b>카카오톡 채널 추가 상태 및 내역</b>, <b>카카오계정(전화번호)</b>, <b>생일</b>을 켜고 아래에도 체크해요 (전화번호·생일은 심사 승인 뒤에 켤 수 있어요)
              </li>
              <li>
                <b>[앱] → [플랫폼 키] → [REST API 키]</b>의 <b>리다이렉트 URI</b>에 이 주소를 추가해요 (기존 주소는 그대로 두기)
                <code className="mt-1 block break-all rounded bg-bg px-2 py-1 text-ink">{setup.callbackUrl}</code>
              </li>
            </ol>
            {!setup.kakaoRestKey && <p className="text-amber-700">설정 메뉴에서 카카오 REST API 키를 먼저 저장해주세요.</p>}
            <div className="space-y-1.5 rounded-xl bg-bg p-3">
              <p className="font-semibold">카카오 동의항목에서 켠 것 (승인된 것만 체크)</p>
              <p className="text-xs text-ink-2">체크한 항목만 손님 로그인 때 요청해요. 승인 전 항목을 체크하면 손님 가입이 오류로 멈춰요. 닉네임은 항상 요청해요.</p>
              {(
                [
                  ["kakaoScopeChannel", "카카오톡 채널 추가 상태 및 내역 (채널 연결 승인 후)"],
                  ["kakaoScopePhone", "카카오계정(전화번호) (심사 승인 후)"],
                  ["kakaoScopeBirthday", "생일 (심사 승인 후)"],
                ] as const
              ).map(([k, label]) => (
                <label key={k} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="h-5 w-5 shrink-0"
                    checked={setup[k] === "1"}
                    onChange={(e) => post({ action: "save-settings", patch: { [k]: e.target.checked ? "1" : "" } }, "저장했어요")}
                  />
                  {label}
                </label>
              ))}
            </div>
            <label className="block">
              채널 ID <span className="text-ink-2">(채널 주소 pf.kakao.com/ 뒤의 값, 예: _ZeUTxl)</span>
              <input className="input mt-1" placeholder="_ZeUTxl" {...sf("kakaoChannelId")} />
            </label>
            <label className="block">
              쿠폰 사용 PIN <span className="text-ink-2">(직원만 아는 숫자 4~8자리)</span>
              <input className="input mt-1" inputMode="numeric" placeholder="예: 2580" {...sf("couponPin")} />
            </label>
            <button className="btn btn-primary" disabled={busy} onClick={() => post({ action: "save-settings", patch: { kakaoChannelId: setup.kakaoChannelId, couponPin: setup.couponPin } }, "저장했어요")}>
              저장
            </button>
          </div>

          <div className="space-y-2">
            <h3 className="font-semibold">개인정보처리방침</h3>
            <p className="text-ink-2">
              손님 QR 화면과 카카오 동의항목 신청에 쓰는 페이지예요. 아래를 채우면 방침에 들어가요. 카카오 신청서의 &apos;개인정보처리방침 URL&apos;에는 이 주소를 넣어요.
            </p>
            <code className="block break-all rounded bg-bg px-2 py-1 text-ink">{setup.origin}/privacy</code>
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="block">보호책임자 이름<input className="input mt-1" placeholder="예: 홍길동 (대표)" {...sf("privacyOwner")} /></label>
              <label className="block">연락처<input className="input mt-1" placeholder="전화 또는 이메일" {...sf("privacyContact")} /></label>
              <label className="block">서버 업체<input className="input mt-1" placeholder="예: 네이버클라우드" {...sf("privacyHosting")} /></label>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                className="btn btn-primary"
                disabled={busy}
                onClick={() => post({ action: "save-settings", patch: { privacyOwner: setup.privacyOwner, privacyContact: setup.privacyContact, privacyHosting: setup.privacyHosting } }, "저장했어요")}
              >
                저장
              </button>
              <a className="btn" href="/privacy" target="_blank">방침 보기</a>
              <a className="btn" href="/join" target="_blank">가입 화면 (심사 캡처용)</a>
              <a className="btn" href="/join/done?preview=1" target="_blank">가입 완료 화면 (심사 캡처용)</a>
            </div>
          </div>

          <div className="space-y-2">
            <h3 className="font-semibold">2. 솔라피 (카톡 쿠폰 발송)</h3>
            <ol className="list-decimal space-y-1.5 pl-5 text-ink-2">
              <li>
                <a className="text-accent underline" href="https://solapi.com" target="_blank" rel="noreferrer">솔라피</a> 가입 → 충전 (건당 요금)
              </li>
              <li>카카오 채널 연동 메뉴에서 가게 채널을 연동하면 나오는 <b>pfId</b>를 복사해요</li>
              <li>API Key 관리에서 <b>API Key</b>와 <b>API Secret</b>을 만들어 복사해요</li>
            </ol>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block">API Key<input className="input mt-1" {...sf("solapiApiKey")} /></label>
              <label className="block">API Secret<input className="input mt-1" {...sf("solapiApiSecret")} /></label>
              <label className="block">채널 pfId<input className="input mt-1" {...sf("solapiPfId")} /></label>
              <label className="block">발신번호 <span className="text-ink-2">(선택)</span><input className="input mt-1" placeholder="솔라피에 등록한 번호" {...sf("solapiFrom")} /></label>
            </div>
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={() =>
                post(
                  { action: "save-settings", patch: { solapiApiKey: setup.solapiApiKey, solapiApiSecret: setup.solapiApiSecret, solapiPfId: setup.solapiPfId, solapiFrom: setup.solapiFrom } },
                  "솔라피 설정을 저장했어요",
                )
              }
            >
              저장
            </button>
            <div className="flex gap-2 pt-1">
              <input className="input" inputMode="tel" placeholder="테스트 받을 내 번호 01012345678" value={testPhone} onChange={(e) => setTestPhone(e.target.value)} />
              <button className="btn" disabled={busy || !setup.solapiReady} onClick={() => post({ action: "test-send", phone: testPhone }, "테스트 메시지를 접수했어요. 카톡을 확인해보세요")}>
                테스트
              </button>
            </div>
            <p className="text-xs text-ink-2">브랜드 메시지는 채널 친구에게만 가요. 테스트하는 번호의 카카오톡으로 가게 채널을 먼저 추가해주세요.</p>
          </div>
        </div>
      </details>

      <Toast msg={toast} onDone={clearToast} />
    </div>
  );
}
