"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";

/**
 * 서버 안에서 열린 브라우저 화면을 폰으로 보고 조작해요.
 * 화면을 터치하면 그 위치를 클릭하고, 아래 입력칸으로 글자를 보내요.
 */
export default function RemoteScreen({ platformId, onError }: { platformId: string; onError: (m: string) => void }) {
  const [tick, setTick] = useState(0);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 900);
    return () => clearInterval(t);
  }, []);

  async function send(input: Record<string, unknown>) {
    setBusy(true);
    try {
      await api(`/api/platforms/${platformId}`, { method: "POST", json: { action: "input", input } });
      setTick((n) => n + 1);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function tap(e: React.MouseEvent<HTMLImageElement>) {
    const box = imgRef.current!.getBoundingClientRect();
    send({ kind: "click", x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height });
  }

  return (
    <div className="mt-3 space-y-2">
      <div className={`overflow-auto rounded-xl border border-line bg-white ${zoom ? "max-h-[70vh]" : ""}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={imgRef}
          src={`/api/platforms/${platformId}/screen?t=${tick}`}
          alt="원격 브라우저 화면. 터치하면 그 위치를 눌러요"
          onClick={tap}
          className={`block cursor-pointer ${zoom ? "w-[220%] max-w-none" : "w-full"}`}
        />
      </div>
      <div className="flex gap-2">
        <input
          className="input"
          placeholder="아이디·비밀번호·인증번호 입력"
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoCapitalize="off"
          autoCorrect="off"
        />
        <button
          className="btn btn-primary"
          disabled={busy || !text}
          onClick={() => send({ kind: "type", text }).then(() => setText(""))}
        >
          보내기
        </button>
      </div>
      <div className="flex flex-wrap gap-2 text-sm">
        <button className="btn" onClick={() => send({ kind: "key", key: "Enter" })}>엔터</button>
        <button className="btn" onClick={() => send({ kind: "key", key: "Backspace" })}>⌫ 지우기</button>
        <button className="btn" onClick={() => send({ kind: "key", key: "Tab" })}>다음 칸</button>
        <button className="btn" onClick={() => send({ kind: "scroll", dy: -500 })}>▲ 위로</button>
        <button className="btn" onClick={() => send({ kind: "scroll", dy: 500 })}>▼ 아래로</button>
        <button className="btn" onClick={() => send({ kind: "back" })}>← 뒤로</button>
        <button className="btn" onClick={() => setZoom(!zoom)}>{zoom ? "축소" : "확대"}</button>
      </div>
      <p className="text-xs text-ink-2">
        입력할 칸을 먼저 화면에서 터치한 뒤 글자를 보내세요. 보낸 비밀번호는 저장되지 않아요.
      </p>
    </div>
  );
}
