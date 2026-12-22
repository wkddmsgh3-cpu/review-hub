"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";
import { PageTitle, Toast } from "@/components/ui";
import UpdateBox from "@/components/UpdateBox";

type S = Record<string, string>;
type Place = { id: string; name: string; category: string; address: string; x: string; y: string };

export default function SettingsPage() {
  const [s, setS] = useState<S | null>(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Place[] | null>(null);
  const [templates, setTemplates] = useState<string[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const clearToast = useCallback(() => setToast(null), []);
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    api<S>("/api/settings").then((d) => {
      setOrigin(location.origin);
      const msg = new URLSearchParams(location.search).get("kakao");
      if (msg) {
        setToast(msg);
        history.replaceState(null, "", "/settings");
      }
      setS(d);
      setTemplates(JSON.parse(d.templates || "[]"));
    });
  }, []);

  async function save(patch: S, msg = "저장했어요") {
    try {
      const d = await api<S>("/api/settings", { method: "POST", json: patch });
      setS(d);
      setToast(msg);
    } catch (e) {
      setToast((e as Error).message);
    }
  }

  async function search(e: React.FormEvent) {
    e.preventDefault();
    try {
      const d = await api<{ items: Place[] }>(`/api/naver/search?q=${encodeURIComponent(q)}`);
      setResults(d.items);
    } catch (e) {
      setToast((e as Error).message);
    }
  }

  function pick(p: Place) {
    const listType = /카페|디저트|베이커리|커피/.test(p.category) ? "cafe" : "restaurant";
    save({ storeName: p.name, naverPlaceId: p.id, naverX: p.x, naverY: p.y, naverAddress: p.address, naverListType: listType }, `'${p.name}'을(를) 내 가게로 설정했어요`);
    setResults(null);
  }

  if (!s) return <p className="text-ink-2">불러오는 중…</p>;
  const field = (k: string) => ({ value: s[k] ?? "", onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setS({ ...s, [k]: e.target.value }) });

  return (
    <div className="space-y-4">
      <PageTitle title="설정" />

      <section className="card p-4 space-y-3">
        <h2 className="font-bold">내 가게 (네이버 플레이스)</h2>
        {s.naverPlaceId ? (
          <div className="rounded-xl bg-bg p-3 text-sm">
            <p className="font-semibold">{s.storeName}</p>
            <p className="text-ink-2">{s.naverAddress}</p>
            <p className="text-xs text-ink-2">플레이스 ID {s.naverPlaceId} · 순위 검색 기준 위치: 가게 좌표</p>
          </div>
        ) : (
          <p className="text-sm text-ink-2">가게 이름으로 검색해서 선택하면, 순위를 잴 때 이 가게를 찾고 가게 위치를 기준으로 검색해요.</p>
        )}
        <form onSubmit={search} className="flex gap-2">
          <input className="input" placeholder="가게 이름 (예: 미례국밥 부산시청점)" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn">검색</button>
        </form>
        {results && (
          <ul className="divide-y divide-line rounded-xl border border-line">
            {results.length === 0 && <li className="p-3 text-sm text-ink-2">검색 결과가 없어요</li>}
            {results.map((p) => (
              <li key={p.id}>
                <button className="w-full p-3 text-left" onClick={() => pick(p)}>
                  <p className="font-semibold">{p.name} <span className="text-xs font-normal text-ink-2">{p.category}</span></p>
                  <p className="text-xs text-ink-2">{p.address}</p>
                </button>
              </li>
            ))}
          </ul>
        )}
        <label className="block text-sm">
          순위 검색 종류
          <select className="input mt-1" {...field("naverListType")} onBlur={() => save({ naverListType: s.naverListType })}>
            <option value="restaurant">음식점</option>
            <option value="cafe">카페</option>
            <option value="place">기타 장소</option>
          </select>
        </label>
      </section>

      <section className="card p-4 space-y-3">
        <h2 className="font-bold">자동 실행</h2>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm">
            매일 순위 확인 시각
            <input type="time" className="input mt-1" {...field("rankCheckTime")} />
          </label>
          <label className="text-sm">
            리뷰 확인 간격 (분)
            <select className="input mt-1" {...field("reviewSyncMinutes")}>
              {["10", "20", "30", "59", "120"].map((m) => <option key={m} value={m}>{m === "59" ? "1시간 (권장)" : m === "120" ? "2시간" : `${m}분`}</option>)}
            </select>
          </label>
        </div>
        <button className="btn btn-primary" onClick={() => save({ rankCheckTime: s.rankCheckTime, reviewSyncMinutes: s.reviewSyncMinutes })}>저장</button>
        <p className="text-xs text-ink-2">앱이 실행 중일 때만 자동으로 돌아가요 (서버에 올리면 24시간).</p>
      </section>

      <section className="card p-4 space-y-3">
        <h2 className="font-bold">카카오톡 알림</h2>
        {s.kakaoConnected ? (
          <div className="flex items-center justify-between rounded-xl bg-green-100 px-3 py-2 text-sm text-green-900">
            <span>✓ 연결됨. 순위 리포트와 새 리뷰 알림이 카카오톡 &apos;나와의 채팅&apos;으로 와요.</span>
            <button className="underline" onClick={() => api("/api/kakao/disconnect", { method: "POST" }).then(() => setS({ ...s, kakaoConnected: "" }))}>연결 해제</button>
          </div>
        ) : (
          <details className="rounded-xl bg-bg p-3 text-sm text-ink-2" open>
            <summary className="cursor-pointer font-semibold text-ink">처음 한 번만 하는 준비 (폰에서도 돼요)</summary>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5">
              <li><a className="text-accent underline" href="https://developers.kakao.com" target="_blank" rel="noreferrer">developers.kakao.com</a>에 카카오 계정으로 로그인 → <b>내 애플리케이션 → 애플리케이션 추가하기</b> (앱 이름: 리뷰허브)</li>
              <li><b>[앱] → [플랫폼 키] → [REST API 키]</b>에서 키를 복사해 아래 칸에 붙여넣기</li>
              <li><b>[카카오 로그인] → [사용 설정]</b>의 상태를 <b>ON</b>, <b>[앱] → [플랫폼 키] → [REST API 키]</b>의 <b>리다이렉트 URI</b>에 아래 주소를 등록
                <code className="mt-1 block break-all rounded bg-card px-2 py-1 text-ink">{origin}/api/kakao/callback</code>
              </li>
              <li><b>플랫폼 → Web</b>에 사이트 도메인 <code className="rounded bg-card px-1 text-ink">{origin}</code> 등록</li>
              <li><b>[카카오 로그인] → [동의항목]</b>에서 <b>카카오톡 메시지 전송</b>을 &apos;선택 동의&apos;로 설정</li>
              <li>아래에서 저장한 뒤 <b>카카오톡 연결하기</b>를 눌러 동의</li>
            </ol>
            <p className="mt-2 text-xs">메뉴 이름은 카카오 개발자 사이트 개편에 따라 조금 다를 수 있어요.</p>
          </details>
        )}
        <label className="block text-sm">REST API 키<input className="input mt-1" {...field("kakaoRestKey")} placeholder="영문+숫자 32자리" /></label>
        <label className="block text-sm">Client Secret <span className="text-ink-2">(카카오 콘솔에서 켰을 때만)</span><input className="input mt-1" {...field("kakaoClientSecret")} /></label>
        <div className="flex flex-wrap gap-2">
          <button className="btn" onClick={() => save({ kakaoRestKey: s.kakaoRestKey, kakaoClientSecret: s.kakaoClientSecret })}>저장</button>
          <a className="btn btn-primary" href="/api/kakao/login" style={{ background: "#FEE500", borderColor: "#FEE500", color: "#191919" }}>카카오톡 연결하기</a>
          <button className="btn" onClick={() => api("/api/notify-test", { method: "POST" }).then(() => setToast("테스트 메시지를 보냈어요")).catch((e) => setToast(e.message))}>테스트 보내기</button>
        </div>
      </section>

      <details className="card p-4">
        <summary className="cursor-pointer font-bold">텔레그램 알림 (선택)</summary>
        <div className="mt-3 space-y-3">
          <p className="text-sm text-ink-2">
            텔레그램에서 @BotFather로 봇을 만들어 토큰을 받고, 만든 봇에게 아무 말이나 보낸 뒤 @userinfobot에게 받은 내 ID를 채팅 ID에 넣어주세요.
          </p>
          <label className="block text-sm">봇 토큰<input className="input mt-1" {...field("telegramBotToken")} placeholder="123456:ABC..." /></label>
          <label className="block text-sm">채팅 ID<input className="input mt-1" {...field("telegramChatId")} placeholder="123456789" /></label>
          <button className="btn btn-primary" onClick={() => save({ telegramBotToken: s.telegramBotToken, telegramChatId: s.telegramChatId })}>저장</button>
        </div>
      </details>

      <section className="card p-4 space-y-3">
        <h2 className="font-bold">답글 템플릿</h2>
        <p className="text-sm text-ink-2">{"{닉네임}"}은 손님 닉네임으로 바뀌어요.</p>
        {templates.map((t, i) => (
          <div key={i} className="flex gap-2">
            <textarea className="input min-h-20" value={t} onChange={(e) => setTemplates(templates.map((x, j) => (j === i ? e.target.value : x)))} />
            <button className="btn self-start" onClick={() => setTemplates(templates.filter((_, j) => j !== i))}>삭제</button>
          </div>
        ))}
        <div className="flex gap-2">
          <button className="btn" onClick={() => setTemplates([...templates, ""])}>템플릿 추가</button>
          <button className="btn btn-primary" onClick={() => save({ templates: JSON.stringify(templates.filter((t) => t.trim())) })}>저장</button>
        </div>
      </section>

      <section className="card p-4 space-y-3">
        <h2 className="font-bold">브라우저</h2>
        <p className="text-sm text-ink-2">배달앱 로그인과 리뷰 수집에 PC에 설치된 브라우저를 사용해요.</p>
        <select className="input" {...field("browserChannel")} onBlur={() => save({ browserChannel: s.browserChannel })}>
          <option value="msedge">Microsoft Edge (윈도우 기본)</option>
          <option value="chrome">Google Chrome</option>
        </select>
      </section>
      <UpdateBox onToast={setToast} />
      <Toast msg={toast} onDone={clearToast} />
    </div>
  );
}
