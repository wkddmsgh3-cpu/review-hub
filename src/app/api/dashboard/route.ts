import { NextResponse, connection } from "next/server";
import { db, todayKst } from "@/lib/db";
import { getSettings } from "@/lib/settings";

export async function GET() {
  await connection();
  const d = db();
  const unanswered = (d.prepare("SELECT COUNT(*) c FROM reviews WHERE reply_status != 'posted'").get() as { c: number }).c;
  const low = (
    d.prepare("SELECT COUNT(*) c FROM reviews WHERE reply_status != 'posted' AND rating <= 3").get() as { c: number }
  ).c;
  const byPlatform = d
    .prepare(
      `SELECT platform, COUNT(*) total, SUM(reply_status != 'posted') unanswered, ROUND(AVG(rating), 2) avg
       FROM reviews GROUP BY platform`,
    )
    .all();
  const week = d
    .prepare(
      `SELECT COUNT(*) c, ROUND(AVG(rating), 2) avg FROM reviews WHERE created_at >= datetime('now', '-7 days')`,
    )
    .get();
  const ranks = d
    .prepare(
      `SELECT k.keyword,
        (SELECT rank FROM rank_checks WHERE keyword_id = k.id AND date = ?) AS today,
        (SELECT rank FROM rank_checks WHERE keyword_id = k.id AND date < ? ORDER BY date DESC LIMIT 1) AS prev,
        (SELECT COUNT(*) FROM rank_checks WHERE keyword_id = k.id AND date = ?) AS checked
       FROM keywords k ORDER BY k.id`,
    )
    .all(todayKst(), todayKst(), todayKst());
  const recent = d
    .prepare("SELECT * FROM reviews ORDER BY COALESCE(created_at, fetched_at) DESC LIMIT 5")
    .all();
  const s = getSettings();
  return NextResponse.json({
    storeName: s.storeName,
    storeSet: !!s.naverPlaceId,
    unanswered,
    low,
    byPlatform,
    week,
    ranks,
    recent,
  });
}
