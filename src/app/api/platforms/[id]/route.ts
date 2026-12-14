import { NextResponse } from "next/server";
import { fail } from "@/lib/http";
import { saveSettings } from "@/lib/settings";
import { platform, type PlatformId } from "@/lib/platforms/registry";
import { REMOTE, activePage, closeContext, currentPageUrl } from "@/lib/platforms/browser";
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
        const vp = page.viewportSize() ?? { width: 412, height: 839 };
        const px = (input.x ?? 0) * vp.width;
        const py = (input.y ?? 0) * vp.height;
        const touch = REMOTE;
        if (input.kind === "click") {
          if (touch) await page.touchscreen.tap(px, py);
          else await page.mouse.click(px, py);
        } else if (input.kind === "type") await page.keyboard.type(input.text ?? "", { delay: 30 });
        else if (input.kind === "key") await page.keyboard.press(input.key ?? "Enter");
        else if (input.kind === "scroll") {
          const dy = input.dy ?? 400;
          await page.mouse.wheel(0, dy).catch(() => {});
          await page.evaluate((d) => window.scrollBy(0, d), dy).catch(() => {});
        } else if (input.kind === "back") await page.goBack().catch(() => {});
        else if (input.kind === "goto" && input.text) {
          const u = /^https?:\/\//.test(input.text) ? input.text : `https://${input.text}`;
          await page.goto(u, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {
            throw new Error("페이지를 열지 못했어요. 주소를 확인하고 다시 시도해주세요");
          });
        }
        await page.waitForTimeout(400);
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
