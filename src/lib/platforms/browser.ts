import path from "node:path";
import fs from "node:fs";
import type { BrowserContext } from "playwright-core";
import { DATA_DIR } from "../db";
import { getSettings } from "../settings";
import { checkNavigation, isRequestAllowed } from "./guard";
import type { PlatformId } from "./registry";

/**
 * 플랫폼마다 별도 브라우저 프로필(data/browser/<플랫폼>)을 써요.
 * 한 번 로그인하면 쿠키가 프로필에 남아서, 이후에는 화면 없이(headless) 리뷰를 가져올 수 있어요.
 * 비밀번호는 앱에 저장하지 않아요.
 *
 * 실행 전에 반드시 lock.ts 의 잠금을 먼저 얻어야 해요 (서버 전체에서 브라우저는 하나만).
 */
export function profileDir(id: PlatformId) {
  const dir = path.join(DATA_DIR, "browser", id);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** 서버(화면 없는 컴퓨터)에서 실행 중이면 로그인 창도 화면 없이 열고, 폰에서 원격으로 조작해요 */
export const REMOTE = process.env.REMOTE_BROWSER === "1";

/** 원격 화면 배율. 화면 캡처는 어차피 412x839 로 나와서 1.5로 그려도 더 선명해지지 않아요 → 기본 1 (docs/remote-login-report.md) */
export const DSF = Math.min(2, Math.max(1, Number(process.env.REMOTE_DSF) || 1));

export const MOBILE = {
  viewport: { width: 412, height: 839 },
  screen: { width: 412, height: 915 },
  userAgent:
    "Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
};

export type LaunchOptions = {
  headless: boolean;
  /** 허용되지 않은 주소로 메인 화면이 이동하려 할 때 (이동은 막혀요) */
  onBlockedNavigation?: (reason: string) => void;
};

export async function launchContext(id: PlatformId, opts: LaunchOptions): Promise<BrowserContext> {
  const headless = REMOTE ? true : opts.headless;
  const { chromium } = await import("playwright-core");
  const s = getSettings();
  const ctx = await chromium.launchPersistentContext(profileDir(id), {
    // .env.local 에 BROWSER_PATH 를 넣으면 그 브라우저를 사용 (Chrome/Edge 위치가 특이할 때)
    ...(process.env.BROWSER_PATH
      ? { executablePath: process.env.BROWSER_PATH }
      : { channel: s.browserChannel || undefined }),
    headless,
    timeout: 45000,
    // 서버(원격)에서는 안드로이드 폰처럼 열어서 사장님 사이트가 모바일 화면으로 보이게 해요
    ...(REMOTE
      ? {
          viewport: MOBILE.viewport,
          screen: MOBILE.screen,
          deviceScaleFactor: DSF,
          isMobile: true,
          hasTouch: true,
          userAgent: MOBILE.userAgent,
        }
      : { viewport: headless ? { width: 1100, height: 820 } : null }),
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
  await ctx.route("**/*", (route) => {
    const req = route.request();
    // 내부망·로컬 주소는 어떤 요청이든 막아요
    if (!isRequestAllowed(req.url())) return route.abort("blockedbyclient");
    // 로그인에 필요 없는 동영상·오디오는 받지 않아요
    if (REMOTE && req.resourceType() === "media") return route.abort("blockedbyclient");
    // 메인 화면 이동은 https + 이 플랫폼 허용 도메인만
    if (req.isNavigationRequest() && !req.frame().parentFrame()) {
      const c = checkNavigation(id, req.url());
      if (!c.ok) {
        opts.onBlockedNavigation?.(c.reason);
        return route.abort("blockedbyclient");
      }
    }
    return route.continue();
  });
  return ctx;
}

/** 브라우저가 닫기 요청에 답하지 않을 때(화면 멈춤 등) 이 플랫폼 프로필로 뜬 브라우저 프로세스를 강제 종료해요 */
export async function closeOrKill(ctx: BrowserContext, id: PlatformId, ms = 10_000) {
  let timer: NodeJS.Timeout | undefined;
  const closed = await Promise.race([
    ctx.close().then(() => true, () => true),
    new Promise<boolean>((r) => (timer = setTimeout(() => r(false), ms))),
  ]);
  clearTimeout(timer);
  if (closed) return;
  const { execFileSync } = await import("node:child_process");
  const marker = `--user-data-dir=${profileDir(id)}`;
  for (const line of execFileSync("ps", ["-eo", "pid=,args="]).toString().split("\n")) {
    const m = line.trim().match(/^(\d+)\s+(.*)$/);
    if (m && m[2].includes(marker) && !m[2].includes("--type=")) {
      try {
        process.kill(Number(m[1]), "SIGKILL");
      } catch {
        /* 이미 종료 */
      }
    }
  }
}
