import { NextResponse, connection } from "next/server";
import fs from "node:fs";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { guardRemoteApi } from "@/lib/request-guard";
import { PLATFORMS } from "@/lib/platforms/registry";
import { REMOTE, profileDir } from "@/lib/platforms/browser";
import { displayUrl } from "@/lib/platforms/guard";
import { getSession, statusOf } from "@/lib/platforms/remote";
import { cleanupStuck } from "@/lib/platforms/cleanup";

export async function GET(req: Request) {
  await connection();
  const denied = await guardRemoteApi(req, { mutating: false });
  if (denied) return denied;
  const s = getSettings() as Record<string, string>;
  const rows = db().prepare("SELECT key, value FROM settings WHERE key LIKE 'syncStatus_%'").all() as {
    key: string;
    value: string;
  }[];
  const status = Object.fromEntries(rows.map((r) => [r.key.replace("syncStatus_", ""), JSON.parse(r.value)]));
  return NextResponse.json({
    remote: REMOTE,
    cleanup: cleanupStuck(),
    platforms: PLATFORMS.map((p) => ({
      ...p,
      reviewUrl: displayUrl(s[`reviewUrl_${p.id}`]) || "",
      hasProfile: fs.readdirSync(profileDir(p.id)).length > 0,
      windowOpen: !!getSession(p.id),
      currentUrl: statusOf(p.id).open ? (statusOf(p.id) as { url: string | null }).url : null,
      closedReason: (statusOf(p.id) as { closed?: string | null }).closed ?? null,
      lastSync: status[p.id] ?? null,
    })),
  });
}
