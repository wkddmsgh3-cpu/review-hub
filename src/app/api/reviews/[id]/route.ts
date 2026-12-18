import { NextResponse } from "next/server";
import { db, nowIso } from "@/lib/db";
import { fail } from "@/lib/http";
import { startLogin } from "@/lib/platforms/remote";
import { guardRemoteApi } from "@/lib/request-guard";
import type { PlatformId } from "@/lib/platforms/registry";

type Row = { id: string; platform: PlatformId; demo: number };

/**
 * action:
 *  - save-draft: 답글 초안 저장
 *  - open: 해당 플랫폼 로그인 창 열기 (연결 화면과 같은 보호·잠금 적용)
 *  - mark-posted: 등록 완료로 표시 (다음 동기화 때 플랫폼의 실제 답글로 덮어써짐)
 *  - reset: 미답변으로 되돌리기
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOriginOk(req)) return fail("허용되지 않은 요청이에요", 403);
  const { id } = await ctx.params;
  const body = (await req.json()) as { action: string; text?: string };
  const row = db().prepare("SELECT id, platform, demo FROM reviews WHERE id = ?").get(id) as Row | undefined;
  if (!row) return fail("리뷰를 찾을 수 없어요", 404);
  try {
    switch (body.action) {
      case "save-draft":
        db().prepare("UPDATE reviews SET draft = ? WHERE id = ?").run(body.text ?? "", id);
        break;
      case "open": {
        // 브라우저를 띄우는 동작이라 연결 화면과 같은 원격 보호를 거쳐요 (서버 모드에 앱 비밀번호가 없으면 거부)
        const denied = await guardRemoteApi(req, { mutating: true });
        if (denied) return denied;
        if (row.demo) throw new Error("샘플 리뷰라서 실제 플랫폼 페이지가 없어요");
        startLogin(row.platform);
        break;
      }
      case "mark-posted":
        db()
          .prepare("UPDATE reviews SET reply = ?, reply_at = ?, reply_status = 'posted', draft = NULL WHERE id = ?")
          .run(body.text ?? "", nowIso(), id);
        break;
      case "reset":
        db().prepare("UPDATE reviews SET reply = NULL, reply_status = 'none' WHERE id = ?").run(id);
        break;
      default:
        throw new Error("알 수 없는 동작");
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}

function sameOriginOk(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return req.headers.get("sec-fetch-site") !== "cross-site";
}
