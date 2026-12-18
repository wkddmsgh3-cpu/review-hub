import path from "node:path";
import fs from "node:fs";
import type { BrowserContext, Page, Request } from "playwright-core";
import { DATA_DIR } from "../db";
import { getSettings } from "../settings";
import { checkNavigation, isRequestAllowed } from "./guard";
import { startEgress } from "./egress";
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
  // 모든 연결은 출구 프록시를 지나요 (내부망 IP 차단, https만). 로컬 주소도 프록시를 거치게 해요
  const egress = await startEgress();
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
    proxy: { server: `http://127.0.0.1:${egress.port}`, bypass: "<-loopback>" },
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    args: [
      "--disable-blink-features=AutomationControlled",
      // 프록시를 우회하는 길 막기: QUIC(UDP) 끄기, WebRTC 는 프록시로만
      "--disable-quic",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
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
  try {
    await installNavigationGuard(ctx, id, (reason) => opts.onBlockedNavigation?.(reason));
  } catch (e) {
    // 이동 검사를 걸지 못한 브라우저는 쓰지 않아요: 닫고(필요하면 강제 종료) 실패로 돌려요
    await closeOrKill(ctx, id);
    throw new Error(`이동 검사를 준비하지 못했어요: ${(e as Error)?.message ?? e}`);
  }
  return ctx;
}

/** 팝업의 첫 요청은 창(frame)이 생기기 전에 와서 frame() 이 예외를 던져요 */
function popupFirstRequest(req: Request) {
  try {
    req.frame();
    return false;
  } catch {
    return true;
  }
}

export type GuardFn = (id: PlatformId, page: Page, blocked: (reason: string) => void) => Promise<void>;

/**
 * 주소 정책을 브라우저에 걸어요: 새 요청은 route, 리다이렉트 중간 단계는 탭마다 CDP 로 보내기 전에 검사.
 * 검사(CDP)가 준비됐다고 확인된 탭만 이동할 수 있어요.
 *  - 첫 탭: 검사 준비에 실패하면 예외 → 브라우저를 쓰지 않음
 *  - 팝업: 첫 이동은 일단 빈 화면으로 대신 답하고, 검사가 준비되면 같은 주소로 다시 보내요(GET).
 *          POST 팝업은 본문을 다시 보낼 수 없어서(인증 값 재전송 금지) 보내기 전에 막고 이유를 알려요.
 *          검사 준비에 실패한 팝업은 닫아요.
 * guard 는 테스트에서 실패를 흉내 낼 때만 바꿔요.
 */
export async function installNavigationGuard(ctx: BrowserContext, id: PlatformId, blocked: (reason: string) => void, guard: GuardFn = guardRedirects) {
  const popupQueue: string[] = [];
  const guarded = new WeakSet<Page>();
  // 1) 새 요청
  await ctx.route("**/*", (route) => {
    const req = route.request();
    // http(s)/ws(s)·data·blob 외 주소, 이름부터 내부망인 주소는 바로 막아요 (IP 기준 검사는 프록시)
    if (!isRequestAllowed(req.url())) return route.abort("blockedbyclient");
    // 로그인에 필요 없는 동영상·오디오는 받지 않아요
    if (REMOTE && req.resourceType() === "media") return route.abort("blockedbyclient");
    if (req.isNavigationRequest()) {
      const popup = popupFirstRequest(req);
      const main = popup || !req.frame().parentFrame();
      if (main) {
        const c = checkNavigation(id, req.url());
        if (!c.ok) {
          blocked(c.reason);
          return route.abort("blockedbyclient");
        }
        if (popup) {
          if (req.method() !== "GET") {
            blocked("새 창으로 로그인 정보를 보내는 이동(POST)은 안전하게 검사할 수 없어서 막았어요. 같은 창에서 로그인해주세요");
            return route.abort("blockedbyclient");
          }
          // 막으면(abort) 브라우저가 팝업을 바로 닫아버려서, 빈 화면을 잠깐 보여주고 검사를 붙인 뒤 진짜로 이동해요
          popupQueue.push(req.url());
          return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: "<!doctype html><title>잠시만요</title>" });
        }
        // 검사가 확인되지 않은 탭의 메인 이동은 보내지 않아요
        let page: Page | null = null;
        try {
          page = req.frame().page();
        } catch {
          page = null;
        }
        if (!page || !guarded.has(page)) {
          blocked("이동 검사가 준비되지 않은 창이라 이동을 막았어요. 다시 시도해주세요");
          return route.abort("blockedbyclient");
        }
      }
    }
    return route.continue();
  });
  const arm = async (p: Page) => {
    await guard(id, p, blocked);
    guarded.add(p);
  };
  // 2) 리다이렉트 중간 단계: Playwright route 는 리다이렉트를 가로채지 못해서, 탭마다 CDP 로 보내기 전에 검사해요
  ctx.on("page", (p) => {
    void (async () => {
      try {
        await arm(p);
      } catch {
        blocked("새 창의 이동 검사를 준비하지 못해서 창을 닫았어요");
        await p.close().catch(() => {});
        return;
      }
      for (let i = 0; i < 20 && !popupQueue.length; i++) await new Promise((r) => setTimeout(r, 50));
      const u = popupQueue.shift();
      if (u && !p.isClosed()) await p.goto(u, { waitUntil: "commit", timeout: 30_000 }).catch(() => {});
    })();
  });
  // 이미 열린 탭(첫 탭): 검사가 걸린 뒤에만 이동할 수 있어요. 실패하면 예외
  await Promise.all(ctx.pages().map(arm));
}

/**
 * 탭 하나의 문서 요청을 보내기 전에 멈춰서, 메인 화면 이동이면 허용 주소인지 확인해요 (리다이렉트 단계마다).
 * 팝업이 열리자마자 리다이렉트되어 이 검사가 붙기 전에 지나간 경우를 대비해, 이동이 끝난 주소도 다시 확인해요.
 */
async function guardRedirects(id: PlatformId, page: Page, blocked: (reason: string) => void) {
  page.on("framenavigated", (f) => {
    if (f.parentFrame()) return;
    const u = f.url();
    if (!u || u === "about:blank" || u.startsWith("chrome-error:")) return;
    const c = checkNavigation(id, u);
    if (!c.ok) {
      blocked(c.reason);
      void page.goto("about:blank").catch(() => {});
    }
  });
  const cdp = await page.context().newCDPSession(page);
  const tree = await cdp.send("Page.getFrameTree");
  const mainId = tree.frameTree.frame.id;
  cdp.on("Fetch.requestPaused", (e) => {
    let ok = true;
    // 첫 요청은 위 route 가 이미 검사했어요. 여기서는 리다이렉트 단계(redirectedRequestId 있음)까지 모두 다시 봐요
    if (e.frameId === mainId) {
      const c = checkNavigation(id, e.request.url);
      if (!c.ok) {
        ok = false;
        blocked(c.reason);
      }
    } else if (!isRequestAllowed(e.request.url)) ok = false;
    void cdp
      .send(ok ? "Fetch.continueRequest" : "Fetch.failRequest", ok ? { requestId: e.requestId } : { requestId: e.requestId, errorReason: "BlockedByClient" })
      .catch(() => {});
  });
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*", resourceType: "Document", requestStage: "Request" }] });
}

function profileProcs(id: PlatformId, execFileSync: typeof import("node:child_process").execFileSync) {
  const marker = `--user-data-dir=${profileDir(id)}`;
  const pids: number[] = [];
  for (const line of execFileSync("ps", ["-eo", "pid=,args="]).toString().split("\n")) {
    const m = line.trim().match(/^(\d+)\s+(.*)$/);
    if (m && m[2].includes(marker)) pids.push(Number(m[1]));
  }
  return pids;
}

/**
 * 브라우저 닫기. 닫기가 실패(거부)하거나 시간 안에 끝나지 않으면 이 플랫폼 프로필로 뜬 프로세스를 강제 종료하고,
 * 프로세스가 실제로 사라졌는지 확인해요. 사라졌으면 true.
 */
export async function closeOrKill(ctx: BrowserContext, id: PlatformId, ms = 10_000): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const closed = await Promise.race([
    ctx.close().then(
      () => true,
      () => false, // 닫기 거부는 성공이 아니에요
    ),
    new Promise<boolean>((r) => (timer = setTimeout(() => r(false), ms))),
  ]);
  clearTimeout(timer);
  const { execFileSync } = await import("node:child_process");
  if (closed && profileProcs(id, execFileSync).length === 0) return true;
  for (let i = 0; i < 25; i++) {
    const pids = profileProcs(id, execFileSync);
    if (!pids.length) return true;
    for (const pid of pids) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        /* 이미 종료 */
      }
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return profileProcs(id, execFileSync).length === 0;
}

/** 테스트 전용: 실제 검사 함수를 감싸서 실패를 흉내 낼 때 써요 */
export const guardRedirectsForTest: GuardFn = (id, page, blocked) => guardRedirects(id, page, blocked);
