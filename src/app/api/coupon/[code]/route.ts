import { NextResponse, connection } from "next/server";
import { db } from "@/lib/db";
import { fail } from "@/lib/http";
import { couponStatus, redeem, type Coupon } from "@/lib/regulars";
import { getSettings } from "@/lib/settings";

type Ctx = { params: Promise<{ code: string }> };

/** 손님이 카운터에서 보여주는 쿠폰 화면 */
export async function GET(_req: Request, ctx: Ctx) {
  await connection();
  const { code } = await ctx.params;
  const c = db()
    .prepare("SELECT k.*, u.nickname FROM coupons k JOIN customers u ON u.id = k.customer_id WHERE k.code = ?")
    .get(code.toUpperCase()) as (Coupon & { nickname: string }) | undefined;
  if (!c) return fail("없는 쿠폰이에요", 404);
  return NextResponse.json({
    storeName: getSettings().storeName,
    code: c.code,
    title: c.title,
    nickname: c.nickname,
    expires: c.expires_at,
    usedAt: c.used_at,
    status: couponStatus(c),
  });
}

/** 직원이 매장 PIN을 넣고 사용 처리 */
export async function POST(req: Request, ctx: Ctx) {
  const { code } = await ctx.params;
  const { pin } = (await req.json()) as { pin?: string };
  try {
    const c = redeem(code, { pin });
    return NextResponse.json({ ok: true, usedAt: c.used_at });
  } catch (e) {
    return fail(e);
  }
}
