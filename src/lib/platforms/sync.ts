import fs from "node:fs";
import path from "node:path";
import type { Page, Response } from "playwright-core";
import { DATA_DIR, db, log, nowIso } from "../db";
import { getSettings } from "../settings";
import { closeContext, isOpen, openContext } from "./browser";
import { extractReviews, type ExtractedReview } from "./extract";
import { platform, type PlatformId } from "./registry";

const CAPTURE_DIR = path.join(DATA_DIR, "captures");

type Captured = { method: string; url: string; status: number; requestBody?: string; body?: unknown };

/** 기록 파일에 토큰/세션 같은 값이 남지 않도록 주소의 민감한 파라미터를 가림 */
function redactUrl(u: string) {
  try {
    const url = new URL(u);
    for (const k of [...url.searchParams.keys()])
      if (/token|auth|session|key|secret|sig|password|pw/i.test(k)) url.searchParams.set(k, "***");
    return url.toString();
  } catch {
    return u;
  }
}

function redactBody(s: string | null) {
  if (!s) return undefined;
  return s.replace(/("?(?:password|passwd|pw|token|accessToken|refreshToken|secret)"?\s*[:=]\s*)"?[^",&}]*"?/gi, '$1"***"');
}

async function captureResponse(res: Response): Promise<Captured | null> {
  const req = res.request();
  const type = req.resourceType();
  if (type !== "xhr" && type !== "fetch") return null;
  const ct = res.headers()["content-type"] || "";
  let body: unknown;
  if (ct.includes("json")) {
    try {
      body = await res.json();
    } catch {
      body = undefined;
    }
  }
  return {
    method: req.method(),
    url: redactUrl(req.url()),
    status: res.status(),
    requestBody: req.method() !== "GET" ? redactBody(req.postData()) : undefined,
    body,
  };
}

function saveCapture(id: PlatformId, name: string, items: Captured[]) {
  fs.mkdirSync(CAPTURE_DIR, { recursive: true });
  const file = path.join(CAPTURE_DIR, `${id}-${name}.json`);
  fs.writeFileSync(file, JSON.stringify({ platform: id, savedAt: nowIso(), requests: items }, null, 1));
  return file;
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

export type SyncResult = { platform: PlatformId; found: number; added: number; captureFile?: string };

/** 저장된 로그인 상태로 리뷰 페이지를 열고, 페이지가 불러오는 데이터에서 리뷰를 수집 */
export async function syncPlatform(id: PlatformId): Promise<SyncResult> {
  const info = platform(id);
  if (!info) throw new Error("알 수 없는 플랫폼");
  const reviewUrl = getSettings()[`reviewUrl_${id}`];
  if (!reviewUrl) throw new Error(`${info.name}: 연결 화면에서 리뷰 페이지를 먼저 저장해주세요`);
  if (isOpen(id)) throw new Error(`${info.name}: 로그인 창이 열려 있어요. 창을 닫은 뒤 다시 시도해주세요`);

  const ctx = await openContext(id, { headless: true });
  const captured: Captured[] = [];
  const pending: Promise<void>[] = [];
  try {
    const page = await ctx.newPage();
    page.on("response", (res) => {
      pending.push(captureResponse(res).then((c) => void (c && captured.push(c))).catch(() => {}));
    });
    await page.goto(reviewUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
    if (/login|signin|auth/i.test(new URL(page.url()).pathname + new URL(page.url()).hostname)) {
      throw new Error(`${info.name}: 로그인이 풀렸어요. 연결 화면에서 다시 로그인해주세요`);
    }
    await autoScroll(page);
    await Promise.all(pending);

    const seen = new Map<string, ExtractedReview>();
    for (const c of captured) for (const r of extractReviews(c.body)) seen.set(r.extId, r);
    const list = [...seen.values()];
    const captureFile = saveCapture(id, "last-sync", captured);
    const added = upsertReviews(id, list);
    if (list.length === 0) {
      log("sync", "warn", `${info.name}: 리뷰를 자동 인식하지 못했어요. 기록 파일: ${captureFile}`);
    } else {
      log("sync", "info", `${info.name}: 리뷰 ${list.length}개 확인, 새 리뷰 ${added}개`);
    }
    saveSettingsStatus(id, list.length ? "ok" : "empty");
    return { platform: id, found: list.length, added, captureFile };
  } catch (e) {
    saveSettingsStatus(id, "error", (e as Error).message);
    log("sync", "error", (e as Error).message);
    throw e;
  } finally {
    await closeContext(id);
  }
}

function saveSettingsStatus(id: PlatformId, status: string, message = "") {
  db()
    .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(`syncStatus_${id}`, JSON.stringify({ status, message, at: nowIso() }));
}

/* ───────── 로그인 창 + 기록 모드 ───────── */

const g = globalThis as unknown as { __rec?: Map<string, Captured[]> };
g.__rec ??= new Map();

/** 화면이 있는 브라우저 창을 열어요. 창이 열려 있는 동안 플랫폼과 주고받는 데이터를 기록해요. */
export async function openLoginWindow(id: PlatformId, url?: string) {
  const info = platform(id)!;
  const ctx = await openContext(id, { headless: false });
  const rec: Captured[] = [];
  g.__rec!.set(id, rec);
  const attach = (p: Page) =>
    p.on("response", (res) => {
      captureResponse(res).then((c) => void (c && rec.push(c))).catch(() => {});
    });
  ctx.pages().forEach(attach);
  ctx.on("page", attach);
  ctx.on("close", () => {
    if (rec.length) saveCapture(id, `record-${Date.now()}`, rec);
    g.__rec!.delete(id);
  });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  // 페이지가 다 열릴 때까지 기다리지 않고 바로 돌아가요. 열리는 과정은 원격 화면에서 보여요.
  void page.goto(url || info.homeUrl, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
  await page.bringToFront().catch(() => {});
}
