import { NextResponse, connection } from "next/server";
import { db } from "@/lib/db";

export async function GET(req: Request) {
  await connection();
  const sp = new URL(req.url).searchParams;
  const where: string[] = [];
  const args: (string | number)[] = [];
  const p = sp.get("platform");
  if (p && p !== "all") {
    where.push("platform = ?");
    args.push(p);
  }
  const status = sp.get("status") || "all";
  if (status === "unanswered") where.push("reply_status != 'posted'");
  if (status === "answered") where.push("reply_status = 'posted'");
  const rating = sp.get("rating");
  if (rating === "low") where.push("rating IS NOT NULL AND rating <= 3");
  const q = sp.get("q");
  if (q) {
    where.push("(content LIKE ? OR author LIKE ? OR menu LIKE ?)");
    args.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(Math.max(Number(sp.get("limit") || 50) || 50, 1), 200);
  const rows = db()
    .prepare(`SELECT * FROM reviews ${w} ORDER BY COALESCE(created_at, fetched_at) DESC LIMIT ?`)
    .all(...args, limit);
  const counts = db()
    .prepare(
      `SELECT platform, COUNT(*) total, SUM(reply_status != 'posted') unanswered, AVG(rating) avg
       FROM reviews GROUP BY platform`,
    )
    .all();
  const demo = (db().prepare("SELECT COUNT(*) c FROM reviews WHERE demo = 1").get() as { c: number }).c;
  return NextResponse.json({ reviews: rows, counts, demo });
}
