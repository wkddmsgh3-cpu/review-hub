import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE, passwordHash } from "@/lib/auth";

/** .env.local 에 APP_PASSWORD 를 정해두면, 비밀번호를 입력해야만 앱을 볼 수 있어요. */
export async function proxy(req: NextRequest) {
  const pw = process.env.APP_PASSWORD;
  if (!pw) return NextResponse.next();
  const { pathname } = req.nextUrl;
  if (pathname === "/login" || pathname === "/api/login") return NextResponse.next();
  // 손님이 쓰는 화면 (QR 체크인, 쿠폰)은 비밀번호 없이 열려야 해요
  if (/^\/(join|coupon|privacy)(\/|$)/.test(pathname) || /^\/api\/(join|coupon)\//.test(pathname)) return NextResponse.next();
  if (req.cookies.get(AUTH_COOKIE)?.value === (await passwordHash(pw))) return NextResponse.next();
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "로그인이 필요해요" }, { status: 401 });
  return NextResponse.redirect(new URL("/login", req.url));
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|icon.svg).*)"],
};
