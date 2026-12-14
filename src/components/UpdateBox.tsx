"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";

type Info = { canUpdate: boolean; current: string; currentMsg: string; latest: string; hasUpdate: boolean; log: string };

export default function UpdateBox({ onToast }: { onToast: (m: string) => void }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [running, setRunning] = useState(false);

  const load = useCallback(() => {
    api<Info>("/api/admin/update").then(setInfo).catch(() => {});
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      api<Info>("/api/admin/update")
        .then((d) => {
          setInfo(d);
          if (d.log.includes("업데이트 완료") || d.log.includes("rror")) setRunning(false);
        })
        .catch(() => {}); // 재시작 중에는 잠깐 응답이 없어요
    }, 4000);
    return () => clearInterval(t);
  }, [running]);

  async function update() {
    if (!confirm("업데이트할까요? 2~5분 동안 앱이 잠깐 멈출 수 있어요.")) return;
    try {
      await api("/api/admin/update", { method: "POST" });
      setRunning(true);
      onToast("업데이트를 시작했어요");
    } catch (e) {
      onToast((e as Error).message);
    }
  }

  if (!info) return null;
  return (
    <section className="card p-4 space-y-2">
      <h2 className="font-bold">앱 업데이트</h2>
      <p className="text-sm text-ink-2">
        현재 버전 <code>{info.current}</code> · {info.currentMsg}
      </p>
      {info.hasUpdate ? (
        <p className="text-sm font-semibold text-accent">새 버전이 있어요 ({info.latest})</p>
      ) : info.latest ? (
        <p className="text-sm text-ink-2">최신 버전이에요</p>
      ) : null}
      {info.canUpdate && (
        <button className="btn btn-primary" disabled={running} onClick={update}>
          {running ? "업데이트 중…" : "지금 업데이트"}
        </button>
      )}
      {info.log && <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-bg p-2 text-xs">{info.log}</pre>}
    </section>
  );
}
