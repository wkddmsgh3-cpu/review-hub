"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";

/**
 * 서버 안에서 휴대폰처럼 열린 브라우저 화면을 보고 조작해요.
 * 누르면 터치, 위아래로 밀면 스크롤. 글자는 아래 입력칸으로 보내요.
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
  const [fails, setFails] = useState(0);
  const [problem, setProblem] = useState("");
  const [since] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [tick, setTick] = useState(0);
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);

  // 이전 화면이 도착(또는 실패)한 뒤 잠깐 쉬고 다음 화면을 요청해서 요청이 밀리지 않게 해요
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleNext = (ms = 1000) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (document.visibilityState === "visible") setTick((n) => n + 1);
      else scheduleNext(2000);
    }, ms);
  };
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  async function send(input: Record<string, unknown>) {
    setBusy(true);
    try {
      await api(`/api/platforms/${platformId}`, { method: "POST", json: { action: "input", input } });
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
      setTick((n) => n + 1);
    }
  }

  function onDown(e: React.PointerEvent) {
    start.current = { x: e.clientX, y: e.clientY };
  }

  function onUp(e: React.PointerEvent) {
    const s = start.current;
    start.current = null;
    if (!s) return;
    const box = imgRef.current!.getBoundingClientRect();
    const dy = e.clientY - s.y;
    if (Math.abs(dy) > 25) {
      // 손가락으로 민 만큼 반대로 스크롤 (화면 비율을 서버 화면 크기로 환산)
      send({ kind: "scroll", dy: Math.round((-dy / box.height) * 839 * 1.5) });
    } else {
      send({ kind: "click", x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height });
    }
  }

  return (
    <div className="mt-3 space-y-2">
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
        <button className="btn" disabled={busy || !url} onClick={() => send({ kind: "goto", text: url.trim() })}>이동</button>
      </div>

      <div className="relative mx-auto w-fit overflow-hidden rounded-2xl border-4 border-ink/80 bg-white">
        {!loaded && (
          <p className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-ink-2">
            서버에서 브라우저를 켜는 중이에요.
            <br />
            처음에는 20~40초 걸릴 수 있어요.
            {fails > 0 && (
              <>
                <br />
                <span className="text-xs">({Math.round((now - since) / 1000)}초 지남)</span>
              </>
            )}
            {problem && (
              <>
                <br />
                <br />
                <span className="text-xs text-red-600">{problem}</span>
              </>
            )}
            {(problem || fails >= 20) && onRestart && (
              <>
                <br />
                <button className="btn mt-3" onClick={onRestart}>창 닫고 다시 열기</button>
              </>
            )}
          </p>
        )}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={imgRef}
          src={`/api/platforms/${platformId}/screen?t=${tick}`}
          alt="원격 휴대폰 화면. 누르면 터치, 위아래로 밀면 스크롤"
          onLoad={() => {
            setLoaded(true);
            setFails(0);
            setProblem("");
            scheduleNext(busy ? 300 : 1000);
          }}
          onError={() => {
            setNow(Date.now());
            const n = fails + 1;
            setFails(n);
            // 몇 번 실패하면 서버가 알려주는 이유를 가져와서 보여줘요
            if (n % 3 === 0)
              fetch(`/api/platforms/${platformId}/screen?t=e${n}`)
                .then((r) => (r.ok ? "" : r.json().then((j: { error?: string }) => j.error ?? `오류 ${r.status}`)))
                .then((m) => setProblem(m))
                .catch(() => setProblem("서버에 연결할 수 없어요"));
            scheduleNext(1500);
          }}
          onPointerDown={onDown}
          onPointerUp={onUp}
          draggable={false}
          className="block touch-none select-none"
          style={{ aspectRatio: "412 / 839", height: "min(56dvh, 600px)", width: "auto" }}
        />
        {busy && <span className="absolute right-2 top-2 rounded-full bg-ink/70 px-2 py-0.5 text-xs text-bg">처리 중…</span>}
      </div>

      <div className="flex gap-2">
        <input
          className="input"
          placeholder="아이디·비밀번호·인증번호"
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
        />
        <button
          className="btn btn-primary"
          disabled={busy || !text}
          onClick={() => send({ kind: "type", text }).then(() => setText(""))}
        >
          보내기
        </button>
      </div>
      <div className="grid grid-cols-4 gap-2 text-sm">
        <button className="btn !px-2" onClick={() => send({ kind: "key", key: "Enter" })}>엔터</button>
        <button className="btn !px-2" onClick={() => send({ kind: "key", key: "Backspace" })}>⌫ 지우기</button>
        <button className="btn !px-2" onClick={() => send({ kind: "back" })}>← 뒤로</button>
        <button className="btn !px-2" onClick={() => setTick((n) => n + 1)}>새로고침</button>
      </div>
      <p className="text-xs text-ink-2">
        입력할 칸을 먼저 화면에서 누른 뒤 글자를 보내세요. 화면을 위아래로 밀면 스크롤돼요. 보낸 비밀번호는 저장되지 않아요.
      </p>
    </div>
  );
}
