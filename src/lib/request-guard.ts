import { NextResponse } from "next/server";
import { AUTH_COOKIE, passwordHash } from "./auth";

/**
 * 원격 브라우저 API 보호 (proxy.ts 와 별도로 한 번 더 확인)
 *  - 앱 비밀번호 쿠키가 맞아야 해요. 서버(REMOTE) 모드인데 APP_PASSWORD 가 없으면 아예 거부해요.
 *  - 변경 요청(POST)은 같은 사이트에서 온 것만 받아요 (다른 사이트가 몰래 보내는 요청 차단).
 */
export async function guardRemoteApi(req: Request, opts: { mutating: boolean }): Promise<NextResponse | null> {
  const pw = process.env.APP_PASSWORD;
  if (!pw) {
    if (process.env.REMOTE_BROWSER === "1")
      return NextResponse.json({ error: "서버에 앱 비밀번호(APP_PASSWORD)가 설정돼 있지 않아 원격 브라우저를 쓸 수 없어요" }, { status: 403 });
  } else {
    const cookie = req.headers.get("cookie") || "";
    const m = cookie.match(new RegExp(`(?:^|;\\s*)${AUTH_COOKIE}=([^;]+)`));
    if (!m || m[1] !== (await passwordHash(pw))) return NextResponse.json({ error: "로그인이 필요해요" }, { status: 401 });
  }
  if (opts.mutating && !sameOrigin(req)) return NextResponse.json({ error: "허용되지 않은 요청이에요" }, { status: 403 });
  return null;
}

function sameOrigin(req: Request) {
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const origin = req.headers.get("origin");
  if (origin) {
    try {
      return !!host && new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return req.headers.get("sec-fetch-site") === "same-origin";
}
