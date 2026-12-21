import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { joinAuthorizeUrl } from "@/lib/kakao";
import { originOf } from "@/lib/origin";

/** 손님이 QR 페이지에서 '카카오로 참여'를 누르면 카카오 로그인으로 보냄 */
export async function GET(req: NextRequest) {
  const origin = originOf(req);
  const consent = req.nextUrl.searchParams.get("consent") === "1" ? "1" : "0";
  const phone = req.nextUrl.searchParams.get("phone") === "1" ? "1" : "0";
  const birthday = req.nextUrl.searchParams.get("birthday") === "1" ? "1" : "0";
  try {
    const state = crypto.randomBytes(16).toString("base64url");
    const res = NextResponse.redirect(joinAuthorizeUrl(`${origin}/api/join/callback`, state));
    const opts = { httpOnly: true, sameSite: "lax" as const, secure: origin.startsWith("https"), maxAge: 600, path: "/api/join" };
    res.cookies.set("join_state", state, opts);
    res.cookies.set("join_consent", consent, opts);
    res.cookies.set("join_phone", phone, opts);
    res.cookies.set("join_birthday", birthday, opts);
    return res;
  } catch (e) {
    return NextResponse.redirect(`${origin}/join?error=${encodeURIComponent((e as Error).message)}`);
  }
}
