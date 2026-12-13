import { NextResponse } from "next/server";
import { kakaoExchangeCode, sendKakao } from "@/lib/kakao";
import { originOf } from "@/lib/origin";

export async function GET(req: Request) {
  const origin = originOf(req);
  const sp = new URL(req.url).searchParams;
  const code = sp.get("code");
  const back = (msg: string) => NextResponse.redirect(`${origin}/settings?kakao=${encodeURIComponent(msg)}`);
  if (!code) return back(`연결 취소됨 (${sp.get("error_description") || sp.get("error") || "코드 없음"})`);
  try {
    await kakaoExchangeCode(code, `${origin}/api/kakao/callback`);
    await sendKakao("✅ 리뷰허브와 카카오톡이 연결됐어요. 앞으로 순위 리포트와 새 리뷰 알림이 여기로 와요.");
    return back("연결 완료! 카카오톡을 확인해보세요");
  } catch (e) {
    return back((e as Error).message);
  }
}
