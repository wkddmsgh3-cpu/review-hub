import { NextResponse } from "next/server";
import { fail } from "@/lib/http";
import { kakaoAuthorizeUrl } from "@/lib/kakao";
import { originOf } from "@/lib/origin";
import { saveSettings } from "@/lib/settings";

export async function GET(req: Request) {
  try {
    const origin = originOf(req);
    saveSettings({ appUrl: origin });
    return NextResponse.redirect(kakaoAuthorizeUrl(`${origin}/api/kakao/callback`));
  } catch (e) {
    return fail(e);
  }
}
