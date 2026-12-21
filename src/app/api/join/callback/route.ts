import { NextResponse, type NextRequest } from "next/server";
import { log } from "@/lib/db";
import { joinProfileFromCode } from "@/lib/kakao";
import { notify } from "@/lib/notify";
import { originOf } from "@/lib/origin";
import { checkIn } from "@/lib/regulars";

export async function GET(req: NextRequest) {
  const origin = originOf(req);
  const sp = req.nextUrl.searchParams;
  const back = (msg: string) => NextResponse.redirect(`${origin}/join?error=${encodeURIComponent(msg)}`);
  const code = sp.get("code");
  if (!code) return back(sp.get("error") === "access_denied" ? "참여를 취소했어요" : `카카오 로그인 실패 (${sp.get("error_description") || sp.get("error") || "코드 없음"})`);
  const state = req.cookies.get("join_state")?.value;
  if (!state || state !== sp.get("state")) return back("시간이 지났어요. 처음부터 다시 눌러주세요");
  try {
    const profile = await joinProfileFromCode(code, `${origin}/api/join/callback`);
    // 가입 화면에서 '(선택) 휴대폰 번호 수집' 에 동의하지 않았으면 카카오가 번호를 줘도 저장하지 않아요
    if (req.cookies.get("join_phone")?.value !== "1") profile.phone = null;
    if (req.cookies.get("join_birthday")?.value !== "1") {
      profile.birthday = null;
      profile.birthdayType = null;
    }
    const r = checkIn(profile, req.cookies.get("join_consent")?.value === "1");
    if (r.isNew) void notify(`🎉 새 단골 회원: ${r.customer.nickname}님${r.customer.marketing_consent ? " (혜택 메시지 동의)" : ""}`);
    const q = new URLSearchParams({ t: r.customer.token });
    if (r.isNew) q.set("new", "1");
    else if (!r.counted) q.set("again", "1");
    const res = NextResponse.redirect(`${origin}/join/done?${q}`);
    res.cookies.delete({ name: "join_state", path: "/api/join" });
    res.cookies.delete({ name: "join_consent", path: "/api/join" });
    res.cookies.delete({ name: "join_phone", path: "/api/join" });
    res.cookies.delete({ name: "join_birthday", path: "/api/join" });
    return res;
  } catch (e) {
    log("regulars", "error", `QR 체크인 실패: ${(e as Error).message}`);
    return back((e as Error).message);
  }
}
