import fs from "node:fs";
import path from "node:path";
import type { Page, Response } from "playwright-core";
import { DATA_DIR, db, log, nowIso } from "../db";
import { getSettings } from "../settings";
import { closeOrKill, killLeftovers, launchContext, testNumber, waitGuarded } from "./browser";
import { finishBrowser, stuckMessage } from "./cleanup";
import { fetchCoupangReviews, isCoupangSearch } from "./coupang";
import { extractReviews, type ExtractedReview } from "./extract";
import { ALLOWED_HOSTS, checkNavigation, safeMessage } from "./guard";
import { readLock, tryAcquire } from "./lock";
import { extractNaverReviews } from "./naver";
import { platform, type PlatformId } from "./registry";

const CAPTURE_DIR = path.join(DATA_DIR, "captures");
/** 원본 응답 저장은 기본 꺼짐. 전용 인식기를 만들 때만 .env.local 에 CAPTURE_RAW=1 을 잠깐 켜요 */
const CAPTURE_RAW = process.env.CAPTURE_RAW === "1";

export class BrowserBusyError extends Error {
  code = "BUSY" as const;
}

/** naver.com, yogiyo.co.kr 처럼 주소의 '사이트' 부분 */
function siteOf(host: string) {
  const parts = host.toLowerCase().split(".");
  return parts.slice(/\.(co|or|go|ne|re)\.kr$/.test(host) ? -3 : -2).join(".");
}

/** 응답 본문은 이 크기까지만 읽어요 */
const MAX_BODY = 5 * 1024 * 1024;

/**
 * 리뷰 인식용 응답 처리. 이 플랫폼 허용 주소의 xhr/fetch JSON 만 메모리에서 읽고,
 * 바로 리뷰 필드(번호·작성자 별명·별점·내용·메뉴·작성일·답글)만 뽑은 뒤 본문은 버려요.
 * 요청 본문·헤더·쿠키는 읽지 않아요. CAPTURE_RAW=1(진단용)일 때만 주소에 review 가 들어간 응답 원본을 남겨요.
 */
export async function readReviews(id: PlatformId, res: Response): Promise<{ reviews: ExtractedReview[]; raw?: { url: string; body: unknown } } | null> {
  const type = res.request().resourceType();
  if (type !== "xhr" && type !== "fetch") return null;
  if (!(res.headers()["content-type"] || "").includes("json")) return null;
  if (Number(res.headers()["content-length"] || 0) > MAX_BODY) return null;
  let u: URL;
  try {
    u = new URL(res.url());
  } catch {
    return null;
  }
  // 이 플랫폼 사이트(허용 주소와 같은 도메인)의 응답만 봐요. 광고·분석 같은 외부 응답은 읽지 않아요
  const sites = ALLOWED_HOSTS[id].map(siteOf);
  if (!sites.includes(siteOf(u.hostname))) return null;
  try {
    const buf = await res.body();
    if (buf.length > MAX_BODY) return null;
    const body = JSON.parse(buf.toString("utf8")) as unknown;
    // 네이버는 전용 인식기만 써요: 자동 인식은 'AI 답글 추천' 목록을 리뷰로 착각했어요 (naver.ts)
    const reviews = id === "naver" ? extractNaverReviews(body) : extractReviews(body);
    // 진단용 원본은 인식 성공과 상관없이 남겨요: 인식기가 모르는 형식일 때가 바로 원본이 필요한 때예요
    const raw = CAPTURE_RAW && /review/i.test(u.pathname) ? { url: `${u.origin}${u.pathname}`, body } : undefined;
    if (!reviews.length && !raw) return null;
    return { reviews, raw };
  } catch {
    return null;
  }
}

function saveRawCapture(id: PlatformId, items: { url: string; body: unknown }[]) {
  fs.mkdirSync(CAPTURE_DIR, { recursive: true, mode: 0o700 });
  const file = path.join(CAPTURE_DIR, `${id}-last-sync.json`);
  fs.writeFileSync(file, JSON.stringify({ platform: id, savedAt: nowIso(), responses: items }, null, 1), { mode: 0o600 });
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

/**
 * 예전 자동 인식이 'AI 답글 추천'을 리뷰로 저장한 줄을 지워요.
 * 그 줄은 작성자·별점·작성일이 모두 비어 있어요. 네이버 진짜 리뷰는 작성자와 작성일이 항상 있어서 겹치지 않아요.
 * 이번 수집에서 진짜 리뷰를 1개 이상 확인했을 때만, 이번에 받은 번호와 답글 등록이 끝난 줄은 빼고 지워요.
 */
export function removeNaverReplyCandidates(list: ExtractedReview[]) {
  const keep = new Set(list.map((r) => `naver:${r.extId}`));
  const rows = db()
    .prepare(
      "SELECT id FROM reviews WHERE platform = 'naver' AND demo = 0 AND author IS NULL AND rating IS NULL AND created_at IS NULL AND reply_status != 'posted'",
    )
    .all() as { id: string }[];
  const del = db().prepare("DELETE FROM reviews WHERE id = ?");
  let n = 0;
  db().transaction(() => {
    for (const r of rows) if (!keep.has(r.id)) n += del.run(r.id).changes;
  })();
  if (n) log("sync", "info", `네이버 스마트플레이스: 리뷰로 잘못 저장됐던 AI 추천 답글 ${n}개를 정리했어요`);
  return n;
}

async function autoScroll(page: Page, rounds = 3) {
  for (let i = 0; i < rounds; i++) {
    await page.mouse.wheel(0, 4000);
    await page.waitForTimeout(800);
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
    if (busy?.stuck) throw new BrowserBusyError(`${info.name}: ${stuckMessage(busy.stuck)}`);
    throw new BrowserBusyError(
      busy?.purpose === "login"
        ? `${info.name}: 로그인 창이 열려 있어서 수집을 미뤘어요. 창을 닫으면 다시 가져와요`
        : `${info.name}: 다른 수집이 진행 중이에요`,
    );
  }

  // 리뷰 필드만 모아요 (응답 본문 전체는 보관하지 않음)
  const seen = new Map<string, ExtractedReview>();
  const raws: { url: string; body: unknown }[] = [];
  const pending: Promise<void>[] = [];
  let ctx;
  try {
    ctx = await launchContext(id, { headless: true });
    // 첫 탭은 실행 때 이동 검사가 걸려 있어요. 새 탭을 열면 검사가 준비된 뒤에만 이동해요
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    if (!(await waitGuarded(page))) throw new Error(`${info.name}: 이동 검사를 준비하지 못했어요. 다시 시도해주세요`);
    // 수집에는 필요 없는 이미지·폰트·동영상을 받지 않아 메모리와 시간을 아껴요 (나머지는 기존 이동 검사로 넘김)
    await page.route("**/*", (route) => {
      const t = route.request().resourceType();
      if (t === "image" || t === "font" || t === "media") return route.abort("blockedbyclient");
      return route.fallback();
    });
    page.on("response", (res) => {
      pending.push(
        readReviews(id, res)
          .then((r) => {
            if (!r) return;
            for (const rv of r.reviews) seen.set(rv.extId, rv);
            if (r.raw) raws.push(r.raw);
          })
          .catch(() => {}),
      );
    });
    // 쿠팡이츠: 리뷰 화면이 보내는 첫 리뷰 요청(오늘 하루치)을 잡아 두었다가 최근 기간을 더 불러와요 (coupang.ts)
    const coupangFirst =
      id === "coupangeats" ? page.waitForRequest((r) => isCoupangSearch(r.url()), { timeout: 40_000 }).catch(() => null) : null;
    await page.goto(nav.url.toString(), { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    const hold = testNumber("REVIEWHUB_TEST_SYNC_HOLD_MS"); // 시험 서버에서만: 수집 브라우저를 오래 열어 둠
    if (hold) await page.waitForTimeout(hold);
    const now = new URL(page.url());
    if (/login|signin|auth/i.test(now.pathname + now.hostname)) {
      throw new Error(`${info.name}: 로그인이 풀렸어요. 연결 화면에서 다시 로그인해주세요`);
    }
    let coupangNote = "";
    if (coupangFirst) {
      const r = await fetchCoupangReviews(page, await coupangFirst);
      coupangNote = r.error ? ` (쿠팡 리뷰 조회: ${r.error})` : ` (쿠팡 리뷰 ${r.pages}쪽 조회, 전체 ${r.total ?? "?"}개)`;
      log("sync", r.error ? "warn" : "info", `${info.name}: 리뷰 조회 ${r.pages}쪽, 전체 ${r.total ?? "?"}개${r.error ? `, 오류: ${r.error}` : ""}`);
    } else {
      await autoScroll(page);
    }
    await Promise.all(pending);

    const list = [...seen.values()];
    if (CAPTURE_RAW && raws.length) saveRawCapture(id, raws);
    const added = upsertReviews(id, list);
    if (id === "naver" && list.length) removeNaverReplyCandidates(list);
    if (list.length === 0) log("sync", "warn", `${info.name}: 리뷰를 자동 인식하지 못했어요${coupangNote}`);
    else log("sync", "info", `${info.name}: 리뷰 ${list.length}개 확인, 새 리뷰 ${added}개`);
    saveSettingsStatus(id, list.length ? "ok" : "empty");
    return { platform: id, found: list.length, added };
  } catch (e) {
    const msg = safeMessage(e);
    saveSettingsStatus(id, "error", msg);
    log("sync", "error", msg);
    throw new Error(msg);
  } finally {
    raws.length = 0;
    seen.clear();
    // 종료가 확인돼야 잠금을 풀어요. 확인 실패면 잠금을 쥔 채 자동 재확인 (cleanup.ts)
    const c = ctx;
    await finishBrowser(owner, id, () => (c ? closeOrKill(c, id) : killLeftovers()));
  }
}

function saveSettingsStatus(id: PlatformId, status: string, message = "") {
  db()
    .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(`syncStatus_${id}`, JSON.stringify({ status, message, at: nowIso() }));
}
