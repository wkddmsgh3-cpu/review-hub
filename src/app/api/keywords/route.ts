import { NextResponse, connection } from "next/server";
import { db, nowIso } from "@/lib/db";
import { fail } from "@/lib/http";
import { checkKeyword } from "@/lib/naver-rank";

export async function GET() {
  await connection();
  const keywords = db().prepare("SELECT * FROM keywords ORDER BY id").all();
  return NextResponse.json({ keywords });
}

export async function POST(req: Request) {
  const { keyword } = (await req.json()) as { keyword?: string };
  const k = keyword?.trim();
  if (!k) return fail("키워드를 입력해주세요");
  try {
    const r = db().prepare("INSERT INTO keywords (keyword, created_at) VALUES (?, ?)").run(k, nowIso());
    // 추가하자마자 오늘 순위를 한 번 확인
    const check = await checkKeyword(Number(r.lastInsertRowid), k).catch((e: Error) => ({ error: e.message }));
    return NextResponse.json({ ok: true, check });
  } catch (e) {
    if (String(e).includes("UNIQUE")) return fail("이미 등록된 키워드예요");
    return fail(e);
  }
}

export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  db().prepare("DELETE FROM rank_checks WHERE keyword_id = ?").run(id);
  db().prepare("DELETE FROM keywords WHERE id = ?").run(id);
  return NextResponse.json({ ok: true });
}
