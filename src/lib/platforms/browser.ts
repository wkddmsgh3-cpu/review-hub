import path from "node:path";
import fs from "node:fs";
import type { BrowserContext } from "playwright-core";
import { DATA_DIR } from "../db";
import { getSettings } from "../settings";
import type { PlatformId } from "./registry";

/**
 * 플랫폼마다 별도 브라우저 프로필(data/browser/<플랫폼>)을 써요.
 * 한 번 로그인하면 쿠키가 프로필에 남아서, 이후에는 화면 없이(headless) 리뷰를 가져올 수 있어요.
 * 비밀번호는 앱에 저장하지 않아요.
 */
const g = globalThis as unknown as { __ctx?: Map<string, BrowserContext> };
g.__ctx ??= new Map();

export function profileDir(id: PlatformId) {
  const dir = path.join(DATA_DIR, "browser", id);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** 서버(화면 없는 컴퓨터)에서 실행 중이면 로그인 창도 화면 없이 열고, 폰에서 원격으로 조작해요 */
export const REMOTE = process.env.REMOTE_BROWSER === "1";

export const MOBILE = {
  viewport: { width: 412, height: 839 },
  screen: { width: 412, height: 915 },
  userAgent:
    "Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
};

export async function openContext(id: PlatformId, opts: { headless: boolean }) {
  if (REMOTE) opts = { headless: true };
  const key = `${id}:${opts.headless ? "h" : "w"}`;
  const existing = g.__ctx!.get(id);
  if (existing) {
    // 같은 프로필은 동시에 하나만 열 수 있어요
    if ((existing as unknown as { __key?: string }).__key === key) return existing;
    await existing.close().catch(() => {});
    g.__ctx!.delete(id);
  }
  const { chromium } = await import("playwright-core");
  const s = getSettings();
  const ctx = await chromium.launchPersistentContext(profileDir(id), {
    // .env.local 에 BROWSER_PATH 를 넣으면 그 브라우저를 사용 (Chrome/Edge 위치가 특이할 때)
    ...(process.env.BROWSER_PATH
      ? { executablePath: process.env.BROWSER_PATH }
      : { channel: s.browserChannel || undefined }),
    headless: opts.headless,
    // 서버(원격)에서는 안드로이드 폰처럼 열어서 사장님 사이트가 모바일 화면으로 보이게 해요
    ...(REMOTE
      ? {
          viewport: MOBILE.viewport,
          screen: MOBILE.screen,
          deviceScaleFactor: 1.5,
          isMobile: true,
          hasTouch: true,
          userAgent: MOBILE.userAgent,
        }
      : { viewport: opts.headless ? { width: 1100, height: 820 } : null }),
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    args: [
      "--disable-blink-features=AutomationControlled",
      // 메모리가 적은 서버용 가벼운 실행 옵션
      ...(REMOTE
        ? [
            "--disable-dev-shm-usage",
            "--disable-gpu",
            "--disable-extensions",
            "--disable-background-networking",
            "--disable-component-update",
            "--disable-default-apps",
            "--disable-sync",
            "--no-first-run",
            "--mute-audio",
            "--renderer-process-limit=2",
            "--js-flags=--max-old-space-size=256",
          ]
        : []),
    ],
  });
  (ctx as unknown as { __key?: string }).__key = key;
  if (REMOTE) {
    // 로그인에 필요 없는 동영상·오디오는 받지 않아요
    await ctx.route("**/*", (route) =>
      route.request().resourceType() === "media" ? route.abort() : route.continue(),
    );
  }
  ctx.on("close", () => {
    if (g.__ctx!.get(id) === ctx) g.__ctx!.delete(id);
  });
  g.__ctx!.set(id, ctx);
  return ctx;
}

export function isOpen(id: PlatformId) {
  return g.__ctx!.has(id);
}

export async function closeContext(id: PlatformId) {
  const c = g.__ctx!.get(id);
  if (c) await c.close().catch(() => {});
  g.__ctx!.delete(id);
}

export function currentPageUrl(id: PlatformId) {
  const c = g.__ctx!.get(id);
  const pages = c?.pages() ?? [];
  return pages.length ? pages[pages.length - 1].url() : null;
}

export function activePage(id: PlatformId) {
  const c = g.__ctx!.get(id);
  const pages = c?.pages() ?? [];
  return pages.length ? pages[pages.length - 1] : null;
}
