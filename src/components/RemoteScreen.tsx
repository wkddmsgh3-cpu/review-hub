"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";

type Status =
  | { open: false; busy: string | null }
  | {
      open: true;
      no: number;
      phase: "queued" | "launching" | "navigating" | "loaded" | "ready" | "noInput" | "loggedIn" | "unconfirmed" | "blocked" | "error";
      message: string;
      elapsedMs: number;
      firstFrameMs: number | null;
      readyMs: number | null;
      url: string | null;
      popup: boolean;
      idleLeftMs: number;
    };

/** 이 시간 안에 로그인 화면이 준비되지 않으면 서버 응답과 상관없이 화면에서 실패로 보여줘요 */
const CLIENT_LIMIT_MS = 60_000;
const SLOW_MS = 15_000;
const STATUS_TIMEOUT_MS = 5_000;
const SETTLED = ["ready", "noInput", "loggedIn", "unconfirmed"];

const PHASE_TEXT: Record<string, string> = {
  queued: "다른 작업이 끝나길 기다리는 중이에요",
  launching: "서버에서 브라우저를 켜는 중이에요",
  navigating: "로그인 페이지에 접속하는 중이에요",
  loaded: "페이지가 열렸어요",
  ready: "로그인 화면이 준비됐어요",
  noInput: "로그인 입력칸을 찾지 못했어요",
  loggedIn: "로그인 쿠키 확인됨",
  unconfirmed: "로그인 여부를 확인하지 못했어요",
};

/**
 * 서버 안에서 휴대폰처럼 열린 브라우저 화면을 보고 조작해요.
 * 누르면 터치, 위아래로 밀면 스크롤. 글자는 아래 입력칸으로 보내요.
 * 진행 상황은 가벼운 /status 로, 화면은 /screen 으로 하나씩 받아요 (요청이 겹치지 않게).
 */
export default function RemoteScreen({
  platformId,
  onError,
  onRestart,
}: {
  platformId: string;
  onError: (m: string) => void;
  onRestart?: () => void;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [frame, setFrame] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [text, setText] = useState("");
  const [showText, setShowText] = useState(false);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflight = useRef(false);
  const sessionNo = useRef<number | null>(null);
  // 서버와 상관없이 이 화면이 직접 재는 시간 (상태 요청이 실패·무응답이어도 흘러가요)
  const [clientStart, setClientStart] = useState(() => Date.now());
  const [lastOk, setLastOk] = useState(() => Date.now());
  // 마지막으로 화면 이미지가 도착한 시각 (서버 상태와 별개로 이미지 전송이 멈췄는지 봐요)
  const [lastFrameAt, setLastFrameAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [clientError, setClientError] = useState<string | null>(null);

  // 화면 요청은 이 함수 하나로만: 이전 화면이 오면(또는 실패하면) 다음 예약, 조작 직후엔 바로
  const nextFrame = useCallback((ms: number) => {
    if (timer.current) clearTimeout(timer.current);
    const fire = () => {
      if (inflight.current) return; // 받는 중인 화면이 오면 그때 다음 화면을 예약해요
      if (document.visibilityState !== "visible") {
        timer.current = setTimeout(fire, 2000);
        return;
      }
      inflight.current = true;
      setFrame((n) => n + 1);
    };
    timer.current = setTimeout(fire, ms);
  }, []);

  useEffect(() => {
    let stop = false;
    let ctl: AbortController | null = null;
    let next: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      ctl = new AbortController();
      const t = setTimeout(() => ctl?.abort(), STATUS_TIMEOUT_MS); // 응답이 없으면 5초에 끊고 다음 주기에 다시
      try {
        const r = await fetch(`/api/platforms/${platformId}/status`, { cache: "no-store", signal: ctl.signal });
        if (stop) return;
        if (r.status === 401) setClientError("앱 로그인이 풀렸어요. 새로고침해서 앱 비밀번호를 다시 넣어주세요");
        else if (r.ok) {
          const st = (await r.json()) as Status;
          setLastOk(Date.now());
          // 다시 열기로 새 세션이 시작되면 화면·시간을 처음부터 다시 재요
          if (st.open && sessionNo.current !== null && st.no !== sessionNo.current) {
            setLoaded(false);
            setFrame(0);
            inflight.current = false;
            setClientError(null);
            setClientStart(Date.now());
            setLastFrameAt(null);
          }
          if (st.open) sessionNo.current = st.no;
          setStatus(st);
        }
      } catch {
        /* 무응답·연결 끊김: 아래 시간 검사로 안내해요 */
      } finally {
        clearTimeout(t);
      }
      if (!stop) next = setTimeout(poll, 1000);
    };
    void poll();
    // 상태 응답이 늦어도 시간 표시·제한은 1초마다 흘러가요
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      // 화면을 떠나거나 다시 시도하면 진행 중인 요청을 모두 정리해요
      stop = true;
      clearInterval(tick);
      ctl?.abort();
      clearTimeout(next);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [platformId]);

  const phase = status?.open ? status.phase : null;
  const settled = !!phase && SETTLED.includes(phase);
  // 서버가 준비됐다고 해도 휴대폰에 화면 이미지가 한 장은 와야 '준비 완료'로 봐요
  const ready = settled && loaded;
  const serverFailed = phase === "error" || phase === "blocked";
  const elapsed = now - clientStart;
  const silentMs = Math.max(0, now - lastOk);
  // 화면 쪽 시간 제한: 60초가 넘었는데 준비 신호가 없으면(서버 무응답 포함) 이유와 재시도를 보여줘요
  const clientTimeout =
    !serverFailed && !ready && elapsed >= CLIENT_LIMIT_MS
      ? silentMs >= SLOW_MS
        ? `서버가 ${Math.round(silentMs / 1000)}초째 응답하지 않아요. 서버 상태나 인터넷 연결을 확인하고 다시 시도해주세요`
        : settled
          ? "서버에서는 로그인 화면이 열렸는데 휴대폰에 화면 이미지가 오지 않아요. 인터넷 연결을 확인하고 다시 시도해주세요"
          : "60초 안에 로그인 화면이 준비되지 않았어요. 다시 시도해주세요"
      : null;
  const failMessage = clientError ?? (serverFailed ? (status as { message: string }).message || "로그인 창을 열지 못했어요" : clientTimeout);
  const failed = !!failMessage;
  const pageExists = !failed && !!phase && !["queued", "launching"].includes(phase);
  // 페이지가 생기면 화면 받기 시작
  useEffect(() => {
    if (pageExists && frame === 0) nextFrame(0);
  }, [pageExists, frame, nextFrame]);
  // 다른 앱을 보다 돌아오면 화면 받기가 멈춰 있었던 것이라, 멈춘 시간을 다시 재요
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible") setLastFrameAt((t) => (t === null ? null : Date.now()));
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  // 실패하면 화면 요청 예약을 멈춰요
  useEffect(() => {
    if (failed && timer.current) clearTimeout(timer.current);
  }, [failed]);

  async function send(cmd: Record<string, unknown>) {
    setBusy(true);
    try {
      await api(`/api/platforms/${platformId}`, { method: "POST", json: { action: "input", input: cmd } });
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
      nextFrame(0);
    }
  }

  function onDown(e: React.PointerEvent) {
    start.current = { x: e.clientX, y: e.clientY };
  }

  function onUp(e: React.PointerEvent) {
    const s = start.current;
    start.current = null;
    if (!s || !imgRef.current) return;
    const box = imgRef.current.getBoundingClientRect();
    const x = (s.x - box.left) / box.width;
    const y = (s.y - box.top) / box.height;
    const dy = e.clientY - s.y;
    if (Math.abs(dy) > 25) {
      // 손가락으로 민 만큼 반대로 스크롤 (화면 비율을 서버 화면 크기로 환산)
      send({ kind: "scroll", x, y, dy: Math.round((-dy / box.height) * 839) });
    } else {
      send({ kind: "click", x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height });
    }
  }

  const sec = Math.round(elapsed / 1000);
  const slow = !failed && !ready && (elapsed >= SLOW_MS || silentMs >= SLOW_MS);
  // 첫 화면 이후 이미지가 멈춘 시간 (화면을 보고 있을 때만)
  const frameStallMs = loaded && lastFrameAt ? Math.max(0, now - lastFrameAt) : 0;
  const frameStalled = !failed && frameStallMs >= SLOW_MS;
  const idleLeft = status?.open ? status.idleLeftMs : null;

  return (
    <div className="mt-3 space-y-2">
      {failed && (
        <div className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          <p>{failMessage}</p>
          {onRestart && (
            <button className="btn mt-2" onClick={onRestart}>
              다시 시도
            </button>
          )}
        </div>
      )}
      {!failed && (phase === "noInput" || phase === "unconfirmed") && status?.open && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p>{status.message}</p>
          {onRestart && (
            <button className="btn mt-2" onClick={onRestart}>
              다시 시도
            </button>
          )}
        </div>
      )}
      {!failed && phase !== "noInput" && phase !== "unconfirmed" && status?.open && status.message && loaded && (
        <p className="text-xs text-ink-2">{status.message}</p>
      )}
      {frameStalled && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p>화면이 {Math.round(frameStallMs / 1000)}초째 새로 오지 않아요. 계속 다시 받아보는 중이에요. 인터넷 연결을 확인하거나 다시 시도해주세요.</p>
          {onRestart && (
            <button className="btn mt-2" onClick={onRestart}>
              다시 시도
            </button>
          )}
        </div>
      )}
      {!failed && slow && loaded && silentMs >= SLOW_MS && (
        <p className="text-xs text-amber-700">서버 응답이 {Math.round(silentMs / 1000)}초째 없어요. 60초가 지나면 다시 시도 버튼이 나와요.</p>
      )}
      {!failed && idleLeft !== null && idleLeft < 2 * 60 * 1000 && (
        <p className="text-xs text-amber-700">
          조작이 없어 {Math.max(1, Math.ceil(idleLeft / 60000))}분 안에 창이 자동으로 닫혀요. 화면을 누르면 연장돼요.
        </p>
      )}

      <div className="flex gap-2">
        <input
          className="input !py-1.5 text-sm"
          placeholder="주소로 이동 (예: self.baemin.com)"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          autoCapitalize="off"
          autoCorrect="off"
          inputMode="url"
        />
        <button className="btn" disabled={busy || !url || !pageExists} onClick={() => send({ kind: "goto", text: url.trim() })}>
          이동
        </button>
      </div>

      <div className="relative mx-auto w-fit overflow-hidden rounded-2xl border-4 border-ink/80 bg-white">
        {!loaded && (
          <div className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-ink-2">
            <div>
              <p>{failed ? "화면을 받지 못했어요" : (phase && PHASE_TEXT[phase]) || "준비 중이에요"}</p>
              {!failed && status?.open && status.message && <p className="mt-1 text-xs">{status.message}</p>}
              {!failed && <p className="mt-1 text-xs">({sec}초 지남)</p>}
              {slow && (
                <p className="mt-2 text-xs text-amber-700">
                  {settled
                    ? "서버에서는 준비됐는데 화면 이미지가 아직 오지 않아요."
                    : "평소보다 오래 걸리고 있어요."}{" "}
                  60초가 지나면 실패 이유와 다시 시도 버튼이 나와요.
                </p>
              )}
            </div>
          </div>
        )}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={imgRef}
          src={frame ? `/api/platforms/${platformId}/screen?f=${frame}` : "data:image/gif;base64,R0lGODlhAQABAAAAACw="}
          alt="원격 휴대폰 화면. 누르면 터치, 위아래로 밀면 스크롤"
          onLoad={() => {
            if (!frame) return;
            inflight.current = false;
            setLoaded(true);
            setLastFrameAt(Date.now());
            nextFrame(1000);
          }}
          onError={() => {
            inflight.current = false;
            if (!failed) nextFrame(1500);
          }}
          onPointerDown={onDown}
          onPointerUp={onUp}
          draggable={false}
          className="block touch-none select-none"
          style={{ aspectRatio: "412 / 839", height: "min(56dvh, 600px)", width: "auto", opacity: loaded ? 1 : 0 }}
        />
        {busy && <span className="absolute right-2 top-2 rounded-full bg-ink/70 px-2 py-0.5 text-xs text-bg">처리 중…</span>}
      </div>

      <div className="flex gap-2">
        <input
          className="input"
          type={showText ? "text" : "password"}
          placeholder="아이디·비밀번호·인증번호"
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
        />
        <button className="btn !px-2 text-xs" type="button" onClick={() => setShowText((v) => !v)} aria-pressed={showText}>
          {showText ? "가리기" : "보기"}
        </button>
        <button
          className="btn btn-primary"
          disabled={busy || !text || !pageExists}
          onClick={() => {
            const t = text;
            setText("");
            setShowText(false);
            void send({ kind: "type", text: t });
          }}
        >
          보내기
        </button>
      </div>
      <div className="grid grid-cols-4 gap-2 text-sm">
        <button className="btn !px-2" onClick={() => send({ kind: "key", key: "Enter" })}>엔터</button>
        <button className="btn !px-2" onClick={() => send({ kind: "key", key: "Backspace" })}>⌫ 지우기</button>
        <button className="btn !px-2" onClick={() => send({ kind: "back" })}>← 뒤로</button>
        <button className="btn !px-2" onClick={() => nextFrame(0)}>새로고침</button>
      </div>
      <p className="text-xs text-ink-2">
        입력할 칸을 먼저 화면에서 누른 뒤 글자를 보내세요. 보낸 글자는 서버 브라우저의 입력칸에 바로 들어가고, 리뷰허브에는 저장하거나 기록하지 않아요.
        로그인 상태(쿠키)는 다음 자동 수집을 위해 서버의 브라우저 프로필에 남아요.
      </p>
    </div>
  );
}
