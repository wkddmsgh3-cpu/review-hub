"use client";
import { useCallback, useEffect, useState } from "react";
import { api, timeAgo } from "@/lib/client";
import { PageTitle, Toast } from "@/components/ui";
import RemoteScreen from "@/components/RemoteScreen";

type P = {
  id: string;
  name: string;
  color: string;
  reviewUrl: string;
  hasProfile: boolean;
  windowOpen: boolean;
  closedReason?: string | null;
  currentUrl: string | null;
  lastSync: { status: string; message: string; at: string } | null;
};

type Cleanup = { platform: string; purpose: string; reason: string; since: number; attempts: number; nextCheckAt: number } | null;

export default function ConnectionsPage() {
  const [list, setList] = useState<P[] | null>(null);
  const [cleanup, setCleanup] = useState<Cleanup>(null);
  const [remote, setRemote] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const clearToast = useCallback(() => setToast(null), []);

  const load = useCallback(() => {
    api<{ platforms: P[]; remote: boolean; cleanup?: Cleanup }>("/api/platforms").then((d) => {
      setList(d.platforms);
      setRemote(d.remote);
      setCleanup(d.cleanup ?? null);
    }).catch((e) => setToast(e.message));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 4000); // 창에서 이동한 페이지 주소를 계속 반영
    return () => clearInterval(t);
  }, [load]);

  async function act(id: string, action: string) {
    setBusy(`${id}:${action}`);
    try {
      const r = await api<{ found?: number; added?: number; url?: string; message?: string }>(`/api/platforms/${id}`, { method: "POST", json: { action } });
      if (action === "recheck") setToast(r.message ?? "다시 확인했어요");
      if (action === "sync") setToast(r.found ? `리뷰 ${r.found}개 확인 (새 리뷰 ${r.added}개)` : "리뷰를 자동 인식하지 못했어요. 아래 안내를 봐주세요");
      if (action === "save-url") setToast("리뷰 페이지로 저장했어요");
      if (action === "login") setToast(remote ? "아래에서 로그인 창을 여는 중이에요" : "PC에 브라우저 창이 열렸어요");
      load();
    } catch (e) {
      setToast((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <PageTitle title="플랫폼 연결" sub="플랫폼마다 한 번만 로그인하면 돼요" />
      <div className="card mb-4 p-4 text-sm text-ink-2 space-y-1">
        <p className="font-semibold text-ink">연결 방법</p>
        <p>① <b>로그인 창 열기</b>를 누르면 {remote ? "이 화면 아래에 로그인 페이지가 보여요. 터치하고 글자를 보내서" : "PC에 브라우저 창이 떠요. 평소처럼"} 로그인해주세요. 보낸 글자는 앱에 저장·기록되지 않아요.</p>
        <p>② 그 창에서 <b>리뷰 관리 페이지</b>로 이동한 뒤, 여기서 <b>이 페이지를 리뷰 페이지로 저장</b>을 눌러주세요.</p>
        <p>③ <b>창 닫기</b> 후 <b>지금 리뷰 가져오기</b>를 눌러 확인해요. 이후에는 자동으로 가져와요.</p>
      </div>

      {cleanup && (
        <div className="card mb-4 border border-red-300 bg-red-50 p-4 text-sm text-red-900" role="alert">
          <p className="font-semibold">이전 브라우저가 꺼졌는지 확인하지 못해서 로그인 창과 리뷰 수집을 잠시 막아뒀어요</p>
          <p className="mt-1 text-xs">원인: {cleanup.reason} · {timeAgo(new Date(cleanup.since).toISOString())}부터 · 자동 재확인 {cleanup.attempts}회</p>
          <p className="mt-1 text-xs">자동으로 계속 다시 확인해요. 바로 확인하려면 아래 버튼을 눌러주세요. 몇 분이 지나도 그대로면 서버를 재시작해야 해요(관리자 안내: docs/security-check.md 7번).</p>
          <button className="btn mt-2" disabled={!!busy} onClick={() => act(cleanup.platform, "recheck")}>
            종료 다시 확인
          </button>
        </div>
      )}

      {!list ? (
        <p className="text-ink-2">불러오는 중…</p>
      ) : (
        <ul className="space-y-3">
          {list.map((p) => {
            const ok = p.lastSync?.status === "ok";
            const b = (a: string) => busy === `${p.id}:${a}`;
            return (
              <li key={p.id} className="card p-4">
                <div className="flex items-center gap-2">
                  <span className="h-3 w-3 rounded-full" style={{ background: p.color }} aria-hidden />
                  <span className="font-bold">{p.name}</span>
                  <span className={`ml-auto rounded-full px-2 py-0.5 text-xs ${ok ? "bg-green-100 text-green-800" : p.reviewUrl ? "bg-amber-100 text-amber-900" : "bg-bg text-ink-2"}`}>
                    {ok ? "✓ 연결됨" : p.lastSync?.status === "error" ? "⚠ 확인 필요" : p.lastSync?.status === "empty" ? "⚠ 인식 실패" : p.reviewUrl ? "가져오기 전" : "연결 안 됨"}
                  </span>
                </div>
                {p.lastSync && (
                  <p className="mt-1 text-xs text-ink-2">
                    마지막 확인 {timeAgo(p.lastSync.at)}
                    {p.lastSync.message && <span className="text-red-500"> · {p.lastSync.message}</span>}
                  </p>
                )}
                {p.lastSync?.status === "empty" && (
                  <p className="mt-1 text-xs text-ink-2">
                    페이지는 열렸지만 리뷰를 자동 인식하지 못했어요. 저장된 페이지가 리뷰 목록 화면이 맞는지 확인해주세요. 맞다면
                    Claude에게 알려주세요. 전용 인식기를 만들 때만 잠깐 기록 기능을 켜요.
                  </p>
                )}
                <p className="mt-2 break-all text-xs text-ink-2">
                  리뷰 페이지: {p.reviewUrl ? <span className="text-ink">{p.reviewUrl}</span> : "저장 안 됨"}
                </p>
                {p.windowOpen && p.currentUrl && (
                  <p className="mt-1 break-all text-xs text-accent">지금 창: {p.currentUrl}</p>
                )}
                {!p.windowOpen && p.closedReason && <p className="mt-1 text-xs text-amber-700">{p.closedReason}</p>}
                {remote && p.windowOpen && <RemoteScreen
                    platformId={p.id}
                    onError={setToast}
                    onRestart={async () => {
                      await api(`/api/platforms/${p.id}`, { method: "POST", json: { action: "close" } }).catch(() => {});
                      await act(p.id, "login");
                    }}
                  />}
                <div className="mt-3 flex flex-wrap gap-2">
                  {!p.windowOpen ? (
                    <button className="btn" disabled={!!busy} onClick={() => act(p.id, "login")}>{b("login") ? "여는 중…" : "로그인 창 열기"}</button>
                  ) : (
                    <>
                      <button className="btn btn-primary" disabled={!!busy} onClick={() => act(p.id, "save-url")}>이 페이지를 리뷰 페이지로 저장</button>
                      <button className="btn" disabled={!!busy} onClick={() => act(p.id, "close")}>창 닫기</button>
                    </>
                  )}
                  <button className="btn" disabled={!!busy || !p.reviewUrl || p.windowOpen} onClick={() => act(p.id, "sync")}>
                    {b("sync") ? "가져오는 중…" : "지금 리뷰 가져오기"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Toast msg={toast} onDone={clearToast} />
    </div>
  );
}
