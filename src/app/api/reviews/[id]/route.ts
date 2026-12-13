import { NextResponse } from "next/server";
import { db, nowIso } from "@/lib/db";
import { fail } from "@/lib/http";
import { getSettings } from "@/lib/settings";
import { openLoginWindow } from "@/lib/platforms/sync";
import type { PlatformId } from "@/lib/platforms/registry";

type Row = { id: string; platform: PlatformId; demo: number };

/**
 * action:
 *  - save-draft: 답글 초안 저장
 *  - open: PC에서 해당 플랫폼 리뷰 페이지를 열기 (답글은 앱에서 복사해 붙여넣기)
 *  - mark-posted: 등록 완료로 표시 (다음 동기화 때 플랫폼의 실제 답글로 덮어써짐)
 *  - reset: 미답변으로 되돌리기
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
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
        if (row.demo) throw new Error("샘플 리뷰라서 실제 플랫폼 페이지가 없어요");
        const url = getSettings()[`reviewUrl_${row.platform}`];
        await openLoginWindow(row.platform, url || undefined);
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
