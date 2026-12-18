import { NextResponse } from "next/server";
import { fail } from "@/lib/http";
import { guardRemoteApi } from "@/lib/request-guard";
import { saveSettings } from "@/lib/settings";
import { platform, type PlatformId } from "@/lib/platforms/registry";
import { safeMessage } from "@/lib/platforms/guard";
import { closeSession, getSession, input, savableCurrentUrl, startLogin, statusOf, type InputCmd } from "@/lib/platforms/remote";
import { syncPlatform } from "@/lib/platforms/sync";
import { cleanupStuck, recheckLocal } from "@/lib/platforms/cleanup";

/**
 * action:
 *  - login: 로그인 창 열기 (바로 돌아오고, 진행 상황은 /status 로 확인)
 *  - save-url: 지금 창에 열린 페이지를 리뷰 페이지로 저장
 *  - close: 창 닫기 (로그인 상태는 유지)
 *  - input: 원격 조작
 *  - sync: 지금 리뷰 가져오기
 *  - recheck: 브라우저 종료를 확인하지 못해 막아둔 상태를 지금 다시 확인
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guardRemoteApi(req, { mutating: true });
  if (denied) return denied;
  const { id } = await ctx.params;
  if (!platform(id)) return fail("알 수 없는 플랫폼", 404);
  const pid = id as PlatformId;
  const { action, input: cmd } = (await req.json().catch(() => ({}))) as { action?: string; input?: InputCmd };
  try {
    switch (action) {
      case "login": {
        const s = startLogin(pid);
        return NextResponse.json({ ok: true, no: s.no });
      }
      case "save-url": {
        const s = getSession(pid);
        if (!s) throw new Error("열린 창이 없어요. 로그인 창을 먼저 열어주세요");
        const u = savableCurrentUrl(s);
        saveSettings({ [`reviewUrl_${pid}`]: u });
        return NextResponse.json({ ok: true, url: u });
      }
      case "close":
        await closeSession(pid);
        return NextResponse.json({ ok: true });
      case "input": {
        const s = getSession(pid);
        if (!s || !cmd) throw new Error("열린 창이 없어요");
        await input(s, cmd);
        return NextResponse.json({ ok: true, status: statusOf(pid) });
      }
      case "sync":
        return NextResponse.json(await syncPlatform(pid));
      case "recheck": {
        const r = await recheckLocal();
        const left = cleanupStuck();
        return NextResponse.json({
          ok: true,
          ...r,
          cleanup: left,
          message: !left
            ? "브라우저 종료를 확인했어요. 다시 사용할 수 있어요"
            : r.checked
              ? `아직 확인되지 않았어요 (${left.reason}). 계속되면 서버를 재시작해주세요`
              : "리뷰 수집 쪽에서 자동으로 다시 확인하고 있어요. 계속되면 서버를 재시작해주세요",
        });
      }
      default:
        throw new Error("알 수 없는 동작");
    }
  } catch (e) {
    const msg = safeMessage(e);
    if (/Executable doesn't exist|Chromium distribution|not found at/i.test(msg))
      return fail("브라우저를 찾지 못했어요. 설정 > 브라우저에서 종류를 바꿔보세요");
    return fail(msg, (e as { code?: string }).code === "BUSY" ? 409 : 400);
  }
}
