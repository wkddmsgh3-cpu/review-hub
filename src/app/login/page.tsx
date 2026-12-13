"use client";
import { useState } from "react";

export default function LoginPage() {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: pw }) });
    if (res.ok) location.href = "/";
    else setErr("비밀번호가 맞지 않아요");
  }
  return (
    <form onSubmit={submit} className="mx-auto mt-24 max-w-xs space-y-3 text-center">
      <h1 className="text-2xl font-bold">리뷰허브</h1>
      <input type="password" className="input text-center" placeholder="비밀번호" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
      {err && <p className="text-sm text-red-500">{err}</p>}
      <button className="btn btn-primary w-full">들어가기</button>
    </form>
  );
}
