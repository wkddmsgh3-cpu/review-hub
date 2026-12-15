import { NextResponse, connection } from "next/server";
import { publicSettings, saveSettings } from "@/lib/settings";

export async function GET() {
  await connection();
  return NextResponse.json(publicSettings());
}

export async function POST(req: Request) {
  const patch = (await req.json()) as Record<string, string>;
  // 가려진 토큰 값이 그대로 돌아오면 저장하지 않음
  for (const k of ["telegramBotToken", "kakaoClientSecret", "solapiApiSecret", "couponPin"]) if (patch[k]?.startsWith("••••")) delete patch[k];
  // 토큰류는 화면에서 바꿀 수 없음
  for (const k of ["kakaoAccessToken", "kakaoRefreshToken", "kakaoAccessExpires", "kakaoConnectedAt"]) delete patch[k];
  saveSettings(patch);
  return NextResponse.json(publicSettings());
}
