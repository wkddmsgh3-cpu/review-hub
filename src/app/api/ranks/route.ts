import { NextResponse, connection } from "next/server";
import { db } from "@/lib/db";

/** 키워드별 최근 N일 순위 기록 */
export async function GET(req: Request) {
  await connection();
  const days = Math.min(Number(new URL(req.url).searchParams.get("days") || 30), 365);
  const keywords = db().prepare("SELECT id, keyword FROM keywords ORDER BY id").all() as { id: number; keyword: string }[];
  const hist = db()
    .prepare(
      `SELECT keyword_id, date, rank, total, top, error, checked_at FROM rank_checks
       WHERE date >= date('now', ?) ORDER BY date`,
    )
    .all(`-${days} days`) as { keyword_id: number; date: string; rank: number | null; top: string | null }[];
  return NextResponse.json({
    keywords: keywords.map((k) => ({
      ...k,
      history: hist
        .filter((h) => h.keyword_id === k.id)
        .map((h) => ({ ...h, top: h.top ? JSON.parse(h.top) : null })),
    })),
  });
}
