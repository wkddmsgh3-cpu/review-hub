import fs from "node:fs";
import path from "node:path";
import type { Page, Response } from "playwright-core";
import { DATA_DIR, db, log, nowIso } from "../db";
import { getSettings } from "../settings";
import { closeOrKill, launchContext } from "./browser";
import { extractReviews, type ExtractedReview } from "./extract";
import { checkNavigation, safeMessage } from "./guard";
import { forget, readLock, releaseLock, remember, tryAcquire } from "./lock";
import { platform, type PlatformId } from "./registry";

const CAPTURE_DIR = path.join(DATA_DIR, "captures");
/** 원본 응답 저장은 기본 꺼짐. 전용 인식기를 만들 때만 .env.local 에 CAPTURE_RAW=1 을 잠깐 켜요 */
const CAPTURE_RAW = process.env.CAPTURE_RAW === "1";

export class BrowserBusyError extends Error {
  code = "BUSY" as const;
}

/** 리뷰 인식용으로만 응답 본문(JSON)을 메모리에서 읽어요. 요청 본문·헤더·쿠키는 읽지 않아요 */
async function readJson(res: Response): Promise<{ url: string; body: unknown } | null> {
  const type = res.request().resourceType();
  if (type !== "xhr" && type !== "fetch") return null;
  if (!(res.headers()["content-type"] || "").includes("json")) return null;
  try {
    return { url: res.url(), body: await res.json() };
  } catch {
    return null;
  }
}

function saveRawCapture(id: PlatformId, items: { url: string; body: unknown }[]) {
  fs.mkdirSync(CAPTURE_DIR, { recursive: true, mode: 0o700 });
  const file = path.join(CAPTURE_DIR, `${id}-last-sync.json`);
  const safe = items.map((c) => {
    const u = new URL(c.url);
    return { url: `${u.origin}${u.pathname}`, body: c.body };
  });
  fs.writeFileSync(file, JSON.stringify({ platform: id, savedAt: nowIso(), responses: safe }, null, 1), { mode: 0o600 });
}

function upsertReviews(id: PlatformId, list: ExtractedReview[]) {
  const stmt = db().prepare(`
    INSERT INTO reviews (id, platform, ext_id, author, rating, content, menu, created_at, reply, reply_status, fetched_at)
    VALUES (@id, @platform, @extId, @author, @rating, @content, @menu, @createdAt, @reply, @status, @now)
    ON CONFLICT(id) DO UPDATE SET
      author = COALESCE(excluded.author, reviews.author),
      rating = COALESCE(excluded.rating, reviews.rating),
      content = excluded.content,
      menu = COALESCE(excluded.menu, reviews.menu),
      created_at = COALESCE(excluded.created_at, reviews.created_at),
      reply = COALESCE(excluded.reply, reviews.reply),
      reply_status = CASE WHEN excluded.reply IS NOT NULL THEN 'posted' ELSE reviews.reply_status END,
      draft = CASE WHEN excluded.reply IS NOT NULL THEN NULL ELSE reviews.draft END,
      fetched_at = excluded.fetched_at
  `);
  const before = (db().prepare("SELECT COUNT(*) c FROM reviews WHERE platform=?").get(id) as { c: number }).c;
  const now = nowIso();
  db().transaction(() => {
    for (const r of list)
      stmt.run({ ...r, id: `${id}:${r.extId}`, platform: id, status: r.reply ? "posted" : "none", now });
  })();
  const after = (db().prepare("SELECT COUNT(*) c FROM reviews WHERE platform=?").get(id) as { c: number }).c;
  return after - before;
}

async function autoScroll(page: Page, rounds = 4) {
  for (let i = 0; i < rounds; i++) {
    await page.mouse.wheel(0, 4000);
    await page.waitForTimeout(1200);
  }
}

export type SyncResult = { platform: PlatformId; found: number; added: number };

/** 저장된 로그인 상태로 리뷰 페이지를 열고, 페이지가 불러오는 데이터에서 리뷰를 수집 */
export async function syncPlatform(id: PlatformId): Promise<SyncResult> {
  const info = platform(id);
  if (!info) throw new Error("알 수 없는 플랫폼");
  const reviewUrl = getSettings()[`reviewUrl_${id}`];
  if (!reviewUrl) throw new Error(`${info.name}: 연결 화면에서 리뷰 페이지를 먼저 저장해주세요`);
  const nav = checkNavigation(id, reviewUrl);
  if (!nav.ok) throw new Error(`${info.name}: 저장된 리뷰 페이지 주소를 쓸 수 없어요 (${nav.reason}). 다시 저장해주세요`);

  // 서버 전체 브라우저 1개: 로그인 창이나 다른 수집이 쓰는 중이면 기다리지 않고 BUSY
  const owner = `sync:${process.pid}:${id}:${Date.now()}`;
  if (!tryAcquire(owner, id, "sync")) {
    const busy = readLock();
    throw new BrowserBusyError(
      busy?.purpose === "login"
        ? `${info.name}: 로그인 창이 열려 있어서 수집을 미뤘어요. 창을 닫으면 다시 가져와요`
        : `${info.name}: 다른 수집이 진행 중이에요`,
    );
  }
  remember(owner);

  const captured: { url: string; body: unknown }[] = [];
  const pending: Promise<void>[] = [];
  let ctx;
  try {
    ctx = await launchContext(id, { headless: true });
    const page = await ctx.newPage();
    page.on("response", (res) => {
      pending.push(readJson(res).then((c) => void (c && captured.push(c))).catch(() => {}));
    });
    await page.goto(nav.url.toString(), { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
    const now = new URL(page.url());
    if (/login|signin|auth/i.test(now.pathname + now.hostname)) {
      throw new Error(`${info.name}: 로그인이 풀렸어요. 연결 화면에서 다시 로그인해주세요`);
    }
    await autoScroll(page);
    await Promise.all(pending);

    const seen = new Map<string, ExtractedReview>();
    for (const c of captured) for (const r of extractReviews(c.body)) seen.set(r.extId, r);
    const list = [...seen.values()];
    if (CAPTURE_RAW) saveRawCapture(id, captured);
    const added = upsertReviews(id, list);
    if (list.length === 0) log("sync", "warn", `${info.name}: 리뷰를 자동 인식하지 못했어요`);
    else log("sync", "info", `${info.name}: 리뷰 ${list.length}개 확인, 새 리뷰 ${added}개`);
    saveSettingsStatus(id, list.length ? "ok" : "empty");
    return { platform: id, found: list.length, added };
  } catch (e) {
    const msg = safeMessage(e);
    saveSettingsStatus(id, "error", msg);
    log("sync", "error", msg);
    throw new Error(msg);
  } finally {
    captured.length = 0;
    if (ctx) await closeOrKill(ctx, id);
    releaseLock(owner);
    forget(owner);
  }
}

function saveSettingsStatus(id: PlatformId, status: string, message = "") {
  db()
    .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(`syncStatus_${id}`, JSON.stringify({ status, message, at: nowIso() }));
}
