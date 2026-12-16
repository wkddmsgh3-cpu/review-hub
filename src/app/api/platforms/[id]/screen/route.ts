import { connection } from "next/server";
import { fail } from "@/lib/http";
import { activePage } from "@/lib/platforms/browser";
import type { PlatformId } from "@/lib/platforms/registry";

/** 원격 로그인 창의 현재 화면 (폰에서 보는 용도) */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await ctx.params;
  const page = activePage(id as PlatformId);
  if (!page) return fail("열린 창이 없어요", 404);
  try {
    const img = await page.screenshot({ type: "jpeg", quality: 45, timeout: 8000, animations: "disabled" });
    return new Response(new Uint8Array(img), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" } });
  } catch (e) {
    return fail(e, 500);
  }
}
