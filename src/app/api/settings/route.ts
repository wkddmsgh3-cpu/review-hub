import { NextResponse, connection } from "next/server";
import { publicSettings, saveSettings } from "@/lib/settings";

export async function GET() {
  await connection();
  return NextResponse.json(publicSettings());
}

export async function POST(req: Request) {
  const patch = (await req.json()) as Record<string, string>;
  // 가려진 토큰 값이 그대로 돌아오면 저장하지 않음
  if (patch.telegramBotToken?.startsWith("••••")) delete patch.telegramBotToken;
  saveSettings(patch);
  return NextResponse.json(publicSettings());
}
