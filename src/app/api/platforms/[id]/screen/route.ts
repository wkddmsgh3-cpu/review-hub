import { connection } from "next/server";
import { fail } from "@/lib/http";
import { guardRemoteApi } from "@/lib/request-guard";
import { safeMessage } from "@/lib/platforms/guard";
import type { PlatformId } from "@/lib/platforms/registry";
import { capture, getSession } from "@/lib/platforms/remote";

/** 원격 로그인 창의 현재 화면 (JPEG). 세션당 캡처는 한 번에 하나만 돌아요 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  await connection();
  const denied = await guardRemoteApi(req, { mutating: false });
  if (denied) return denied;
  const { id } = await ctx.params;
  const s = getSession(id as PlatformId);
  if (!s) return fail("열린 창이 없어요", 404);
  try {
    const img = await capture(s);
    return new Response(new Uint8Array(img), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store", "X-Session": String(s.no) },
    });
  } catch (e) {
    return fail(safeMessage(e), 503);
  }
}
