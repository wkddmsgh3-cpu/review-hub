import { NextResponse, connection } from "next/server";
import { fail } from "@/lib/http";
import { guardRemoteApi } from "@/lib/request-guard";
import { platform, type PlatformId } from "@/lib/platforms/registry";
import { statusOf } from "@/lib/platforms/remote";

/** 로그인 창 진행 상황 (화면 캡처 없이 가볍게) */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  await connection();
  const denied = await guardRemoteApi(req, { mutating: false });
  if (denied) return denied;
  const { id } = await ctx.params;
  if (!platform(id)) return fail("알 수 없는 플랫폼", 404);
  return NextResponse.json(statusOf(id as PlatformId), { headers: { "Cache-Control": "no-store" } });
}
