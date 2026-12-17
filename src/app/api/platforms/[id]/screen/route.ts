import os from "node:os";
import { connection } from "next/server";
import type { CDPSession, Page } from "playwright-core";
import { fail } from "@/lib/http";
import { activePage, closeContext } from "@/lib/platforms/browser";
import type { PlatformId } from "@/lib/platforms/registry";

const g = globalThis as unknown as { __cdp?: WeakMap<Page, CDPSession>; __shotFails?: Map<string, number> };
g.__cdp ??= new WeakMap();
g.__shotFails ??= new Map();

function withTimeout<T>(p: Promise<T>, ms: number) {
  return Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("화면 응답 없음")), ms))]);
}

/** 원격 로그인 창의 현재 화면 (폰에서 보는 용도). 글꼴·페이지 로딩을 기다리지 않고 지금 화면을 바로 찍어요 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await ctx.params;
  const page = activePage(id as PlatformId);
  if (!page || page.isClosed()) return fail("열린 창이 없어요. 창 닫기 후 다시 열어주세요", 404);
  try {
    let s = g.__cdp!.get(page);
    if (!s) {
      s = await withTimeout(page.context().newCDPSession(page), 10000);
      g.__cdp!.set(page, s);
    }
    const { data } = await withTimeout(
      s.send("Page.captureScreenshot", { format: "jpeg", quality: 45, optimizeForSpeed: true }),
      10000,
    );
    g.__shotFails!.delete(id);
    return new Response(Buffer.from(data, "base64"), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" },
    });
  } catch (e) {
    g.__cdp!.delete(page);
    const n = (g.__shotFails!.get(id) ?? 0) + 1;
    g.__shotFails!.set(id, n);
    const mem = `서버 남은 메모리 ${Math.round(os.freemem() / 1048576)}MB / 전체 ${Math.round(os.totalmem() / 1048576)}MB`;
    // 계속 실패하면 멈춘 브라우저를 정리해서 다시 열 수 있게 해요
    if (n >= 6) {
      g.__shotFails!.delete(id);
      await closeContext(id as PlatformId);
      return fail(`브라우저가 멈춰서 닫았어요. 다시 열어주세요. (${mem})`, 503);
    }
    return fail(`${(e as Error).message} (${mem})`, 500);
  }
}
