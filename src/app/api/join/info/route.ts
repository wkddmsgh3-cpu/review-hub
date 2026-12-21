import { NextResponse, connection } from "next/server";
import { rules } from "@/lib/regulars";
import { getSettings } from "@/lib/settings";

/** QR 첫 화면에 보여줄 가게 이름과 첫 방문 혜택 */
export async function GET() {
  await connection();
  const s = getSettings();
  return NextResponse.json({
    storeName: s.storeName,
    address: s.naverAddress,
    channelId: s.kakaoChannelId,
    privacyOwner: s.privacyOwner,
    privacyContact: s.privacyContact,
    privacyHosting: s.privacyHosting,
    ready: !!s.kakaoRestKey,
    welcome: rules().filter((r) => r.kind === "welcome" && r.enabled).map((r) => r.title),
    revisit: rules().filter((r) => r.kind === "revisit" && r.enabled).map((r) => ({ days: r.days, title: r.title })),
    birthday: rules().filter((r) => r.kind === "birthday" && r.enabled).map((r) => ({ days: r.days, title: r.title })),
  });
}
