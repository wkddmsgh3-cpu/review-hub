import { NextResponse } from "next/server";
import { fail } from "@/lib/http";
import { notify } from "@/lib/notify";

export async function POST() {
  const ok = await notify("✅ 리뷰허브 알림 테스트예요. 이 메시지가 보이면 설정 완료!");
  return ok ? NextResponse.json({ ok }) : fail("전송 실패. 봇 토큰과 채팅 ID를 확인해주세요");
}
