import { NextResponse } from "next/server";
import { fail } from "@/lib/http";
import { saveSettings } from "@/lib/settings";
import { platform, type PlatformId } from "@/lib/platforms/registry";
import { activePage, closeContext, currentPageUrl } from "@/lib/platforms/browser";
import { openLoginWindow, syncPlatform } from "@/lib/platforms/sync";

/**
 * action:
 *  - login: PC에 로그인 창 열기
 *  - save-url: 지금 창에 열린 페이지를 리뷰 페이지로 저장
 *  - close: 창 닫기 (로그인 상태는 유지)
 *  - sync: 지금 리뷰 가져오기
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!platform(id)) return fail("알 수 없는 플랫폼", 404);
  const pid = id as PlatformId;
  const { action, url, input } = (await req.json()) as {
    action: string;
    url?: string;
    input?: { kind: string; x?: number; y?: number; text?: string; key?: string; dy?: number };
  };
  try {
    switch (action) {
      case "login":
        await openLoginWindow(pid);
        return NextResponse.json({ ok: true });
      case "save-url": {
        const u = url || currentPageUrl(pid);
        if (!u || !/^https?:/.test(u)) throw new Error("열린 창이 없어요. 로그인 창을 먼저 열어주세요");
        saveSettings({ [`reviewUrl_${pid}`]: u });
        return NextResponse.json({ ok: true, url: u });
      }
      case "close":
        await closeContext(pid);
        return NextResponse.json({ ok: true });
      case "input": {
        // 원격 로그인 창 조작 (x, y 는 화면 대비 비율 0~1)
        const page = activePage(pid);
        if (!page || !input) throw new Error("열린 창이 없어요");
        const vp = page.viewportSize() ?? { width: 1100, height: 820 };
        if (input.kind === "click") await page.mouse.click((input.x ?? 0) * vp.width, (input.y ?? 0) * vp.height);
        else if (input.kind === "type") await page.keyboard.type(input.text ?? "", { delay: 30 });
        else if (input.kind === "key") await page.keyboard.press(input.key ?? "Enter");
        else if (input.kind === "scroll") await page.mouse.wheel(0, input.dy ?? 400);
        else if (input.kind === "back") await page.goBack().catch(() => {});
        else if (input.kind === "goto" && input.text) await page.goto(input.text, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(300);
        return NextResponse.json({ ok: true, url: page.url() });
      }
      case "sync":
        return NextResponse.json(await syncPlatform(pid));
      default:
        throw new Error("알 수 없는 동작");
    }
  } catch (e) {
    const msg = (e as Error).message || "";
    if (/Executable doesn't exist|Chromium distribution|not found at/i.test(msg))
      return fail("PC에서 Chrome 또는 Edge를 찾지 못했어요. 설정 > 브라우저에서 종류를 바꿔보세요");
    return fail(e);
  }
}
