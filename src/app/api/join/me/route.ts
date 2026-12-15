import { NextResponse, connection } from "next/server";
import { db, log, nowIso } from "@/lib/db";
import { fail } from "@/lib/http";
import { couponStatus, couponsOf, customerByToken } from "@/lib/regulars";
import { getSettings } from "@/lib/settings";

/** 손님 본인 화면 (QR 체크인 뒤). 링크의 t 값이 곧 본인 확인이에요 */
export async function GET(req: Request) {
  await connection();
  const c = customerByToken(new URL(req.url).searchParams.get("t") ?? "");
  if (!c) return fail("회원 정보를 찾을 수 없어요. QR을 다시 찍어주세요", 404);
  const s = getSettings();
  return NextResponse.json({
    storeName: s.storeName,
    channelId: s.kakaoChannelId,
    nickname: c.nickname,
    visitCount: c.visit_count,
    channelFriend: !!c.channel_friend,
    consent: !!c.marketing_consent,
    coupons: couponsOf(c.id).map((k) => ({ code: k.code, title: k.title, expires: k.expires_at, status: couponStatus(k) })),
  });
}

/** action: consent-on | consent-off(혜택 메시지 그만 받기) | delete(회원 탈퇴, 기록 모두 삭제) */
export async function POST(req: Request) {
  const { t, action } = (await req.json()) as { t?: string; action?: string };
  const c = customerByToken(t ?? "");
  if (!c) return fail("회원 정보를 찾을 수 없어요", 404);
  if (action === "consent-on") db().prepare("UPDATE customers SET marketing_consent = 1, consent_at = ? WHERE id = ?").run(nowIso(), c.id);
  else if (action === "consent-off") db().prepare("UPDATE customers SET marketing_consent = 0 WHERE id = ?").run(c.id);
  else if (action === "delete") {
    db().prepare("DELETE FROM customers WHERE id = ?").run(c.id);
    log("regulars", "info", "손님 한 분이 회원 탈퇴했어요 (기록 삭제)");
  } else return fail("알 수 없는 요청이에요");
  return NextResponse.json({ ok: true });
}
