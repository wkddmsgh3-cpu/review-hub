import { NextResponse } from "next/server";
import { saveSettings } from "@/lib/settings";

export async function POST() {
  saveSettings({ kakaoAccessToken: "", kakaoRefreshToken: "", kakaoAccessExpires: "", kakaoConnectedAt: "" });
  return NextResponse.json({ ok: true });
}
