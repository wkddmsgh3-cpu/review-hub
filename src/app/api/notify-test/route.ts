import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { fail } from "@/lib/http";
import { notify } from "@/lib/notify";

export async function POST() {
  const ok = await notify("✅ 리뷰허브 알림 테스트예요. 이 메시지가 보이면 설정 완료!");
  if (ok) return NextResponse.json({ ok });
  const last = db().prepare("SELECT message FROM logs WHERE kind='notify' ORDER BY id DESC LIMIT 1").get() as
    | { message: string }
    | undefined;
  return fail(last?.message || "연결된 알림이 없어요. 카카오톡이나 텔레그램을 먼저 연결해주세요");
}
