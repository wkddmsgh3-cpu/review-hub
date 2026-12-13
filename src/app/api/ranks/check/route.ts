import { NextResponse } from "next/server";
import { fail } from "@/lib/http";
import { checkAllKeywords, formatRankReport } from "@/lib/naver-rank";
import { notify } from "@/lib/notify";

export async function POST(req: Request) {
  try {
    const { send } = (await req.json().catch(() => ({}))) as { send?: boolean };
    const rows = await checkAllKeywords();
    const report = formatRankReport(rows);
    const sent = send ? await notify(report) : false;
    return NextResponse.json({ rows, report, sent });
  } catch (e) {
    return fail(e);
  }
}
