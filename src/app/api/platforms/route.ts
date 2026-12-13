import { NextResponse, connection } from "next/server";
import fs from "node:fs";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { PLATFORMS } from "@/lib/platforms/registry";
import { REMOTE, currentPageUrl, isOpen, profileDir } from "@/lib/platforms/browser";

export async function GET() {
  await connection();
  const s = getSettings() as Record<string, string>;
  const rows = db().prepare("SELECT key, value FROM settings WHERE key LIKE 'syncStatus_%'").all() as {
    key: string;
    value: string;
  }[];
  const status = Object.fromEntries(rows.map((r) => [r.key.replace("syncStatus_", ""), JSON.parse(r.value)]));
  return NextResponse.json({
    remote: REMOTE,
    platforms: PLATFORMS.map((p) => ({
      ...p,
      reviewUrl: s[`reviewUrl_${p.id}`] || "",
      hasProfile: fs.readdirSync(profileDir(p.id)).length > 0,
      windowOpen: isOpen(p.id),
      currentUrl: currentPageUrl(p.id),
      lastSync: status[p.id] ?? null,
    })),
  });
}
