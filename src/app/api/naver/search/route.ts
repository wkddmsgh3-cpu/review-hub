import { NextResponse } from "next/server";
import { fail } from "@/lib/http";
import { searchPlaces } from "@/lib/naver-rank";

/** 설정 화면에서 가게 이름으로 내 가게를 찾을 때 사용 */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const q = sp.get("q")?.trim();
  if (!q) return fail("검색어를 입력해주세요");
  try {
    const listType = sp.get("type") || "place";
    const { items } = await searchPlaces(q, { listType });
    return NextResponse.json({ items: items.slice(0, 10) });
  } catch (e) {
    return fail(e, 502);
  }
}
