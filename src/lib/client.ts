"use client";

export async function api<T = unknown>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.json !== undefined ? { "Content-Type": "application/json" } : init?.headers,
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  if (res.status === 401) {
    location.href = "/login";
    throw new Error("로그인이 필요해요");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `오류 (${res.status})`);
  return data as T;
}

export function timeAgo(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(+d)) return iso;
  const s = (Date.now() - +d) / 1000;
  if (s < 60) return "방금";
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}일 전`;
  return d.toLocaleDateString("ko-KR", { month: "short", day: "numeric" });
}

export type Review = {
  id: string;
  platform: string;
  author: string | null;
  rating: number | null;
  content: string | null;
  menu: string | null;
  created_at: string | null;
  reply: string | null;
  draft: string | null;
  reply_status: "none" | "posted";
  demo: number;
};
