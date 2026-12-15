"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";

type P = { qrSvg: string; storeName: string; rules: { kind: string; title: string; enabled: number }[] };

/** 매장에 붙일 QR 포스터 (A4 인쇄용) */
export default function Poster() {
  const [p, setP] = useState<P | null>(null);
  useEffect(() => {
    api<P>("/api/regulars").then(setP);
  }, []);
  if (!p) return <p className="text-ink-2">불러오는 중…</p>;
  const welcome = p.rules.find((r) => r.kind === "welcome" && r.enabled);
  return (
    <div className="mx-auto max-w-md bg-white p-8 text-center text-black print:p-0">
      <style>{`@media print { body { background: #fff } main { padding: 0 !important } .no-print { display: none } }`}</style>
      <p className="text-lg font-semibold">{p.storeName}</p>
      <h1 className="mt-3 text-4xl font-black leading-tight">QR 찍고<br />단골 쿠폰 받으세요</h1>
      {welcome && <p className="mt-4 text-xl font-bold" style={{ color: "#257de0" }}>🎁 {welcome.title}</p>}
      <div className="mx-auto mt-6 w-72" dangerouslySetInnerHTML={{ __html: p.qrSvg }} />
      <p className="mt-6 text-base">카메라로 찍고 <b style={{ background: "#FEE500", padding: "2px 6px", borderRadius: 4 }}>카카오로 참여</b>만 누르면 끝!</p>
      <p className="mt-1 text-sm text-gray-600">전화번호 입력 없음 · 다음 방문 쿠폰은 카카오톡으로</p>
      <button className="no-print btn btn-primary mt-8" onClick={() => print()}>인쇄하기</button>
    </div>
  );
}
