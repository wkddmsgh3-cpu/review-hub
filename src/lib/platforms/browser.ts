import path from "node:path";
import fs from "node:fs";
import type { BrowserContext, Page, Request } from "playwright-core";
import { DATA_DIR } from "../db";
import { getSettings } from "../settings";
import { checkNavigation, isRequestAllowed } from "./guard";
import { startEgress } from "./egress";
import { browserMajorVersion, ensureDisplay, headfulPlatforms, mobileUserAgent } from "./display";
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

/**
 * 시험 전용 고장 주입. REVIEWHUB_TEST_FAULTS=1 로 켠 서버에서만 data/test-faults 파일의 단어를 읽어요.
 *  - check-false: 마무리 때 종료 확인 결과를 '남아 있음'으로, check-throw: 마무리 때 종료 확인 중 예외
 *  - precheck-false: 실행 전 확인에서 '이전 브라우저 남아 있음'
 *  - guard-fail: 이동 검사 설치 실패, launch-fail: 브라우저 실행 실패
 * 운영 서버에서는 환경변수가 없어서 항상 비어 있어요.
 */
/** 시험 전용 숫자 설정 (REVIEWHUB_TEST_FAULTS=1 일 때만). 예: 수집 중 브라우저를 일부러 오래 열어 두기 */
export function testNumber(name: string) {
  if (process.env.REVIEWHUB_TEST_FAULTS !== "1") return 0;
  return Number(process.env[name]) || 0;
}

function testFault(name: string) {
  if (process.env.REVIEWHUB_TEST_FAULTS !== "1") return false;
  try {
    return fs.readFileSync(path.join(DATA_DIR, "test-faults"), "utf8").split(/\s+/).includes(name);
  } catch {
    return false;
  }
}

export async function launchContext(id: PlatformId, opts: LaunchOptions): Promise<BrowserContext> {
  // 이전 브라우저가 남아 있으면(정리 실패·서버 재시작 직후 등) 새로 띄우지 않아요
  if (!(await killLeftovers("precheck"))) throw new Error("이전 브라우저가 아직 남아 있어서 새로 열지 않았어요");
  if (testFault("launch-fail")) throw new Error("시험: 브라우저 실행 실패");
  const { chromium } = await import("playwright-core");
  const s = getSettings();
  // 모든 연결은 출구 프록시를 지나요 (내부망 IP 차단, https만). 로컬 주소도 프록시를 거치게 해요
  const egress = await startEgress();
  // 서버에서 자동 접속 차단이 강한 플랫폼(기본: 쿠팡이츠)은 가상 화면 위 일반 브라우저로 열어요.
  // 가상 화면을 못 켜면 기존처럼 화면 없이 열어요
  const special = REMOTE && headfulPlatforms().has(id);
  // 같은 플랫폼은 주소창 정보(UA)도 실제 브라우저 버전에 맞춰요 (버전이 서로 다르면 자동 접속으로 의심받아요)
  const major = special ? browserMajorVersion(process.env.BROWSER_PATH || chromium.executablePath()) : null;
  const userAgent = major ? mobileUserAgent(major) : MOBILE.userAgent;
  const launch = (display: string | null) => {
    const headless = REMOTE ? !display : opts.headless;
    console.log(`[browser] ${id} 실행: ${headless ? "화면 없음" : `가상 화면 ${display}`}${major ? `, UA 버전 ${major}` : ""}`);
    return chromium.launchPersistentContext(profileDir(id), {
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
            userAgent,
          }
        : { viewport: headless ? { width: 1100, height: 820 } : null }),
      ...(display ? { env: { ...process.env, DISPLAY: display } } : {}),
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
              ...(display ? ["--window-position=0,0", "--window-size=412,915"] : []),
            ]
          : []),
      ],
    });
  };
  const display = special ? await ensureDisplay() : null;
  let ctx: BrowserContext;
  try {
    ctx = await launch(display);
  } catch (e) {
    if (!display) throw e;
    // 화면 있는 브라우저가 실패하면 기존처럼 화면 없이 한 번 더 열어요
    console.log(`[browser] ${id} 가상 화면 실행 실패, 화면 없이 다시 열어요: ${String((e as Error)?.message ?? e).split("\n")[0]}`);
    if (!(await killLeftovers("precheck"))) throw new Error("이전 브라우저가 아직 남아 있어서 새로 열지 않았어요");
    ctx = await launch(null);
  }
  try {
    if (testFault("guard-fail")) throw new Error("시험: 이동 검사 설치 실패");
    await installNavigationGuard(ctx, id, (reason) => opts.onBlockedNavigation?.(reason));
    // 시험 전용: 가짜 사이트 응답을 붙일 수 있게 해요 (REVIEWHUB_TEST_FAULTS=1 인 시험 프로세스에서만)
    const testHook = (globalThis as { __reviewhubTestContext?: (c: BrowserContext, p: PlatformId) => Promise<void> }).__reviewhubTestContext;
    if (process.env.REVIEWHUB_TEST_FAULTS === "1" && testHook) await testHook(ctx, id);
  } catch (e) {
    // 이동 검사를 걸지 못한 브라우저는 쓰지 않아요: 닫고(필요하면 강제 종료) 실패로 돌려요.
    // 종료 확인은 호출한 쪽(finishBrowser)이 다시 하고, 확인되기 전에는 잠금을 풀지 않아요
    await closeOrKill(ctx, id).catch(() => false);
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

const readiness = new WeakMap<BrowserContext, (page: Page) => Promise<boolean>>();

/** 코드로 연 새 탭의 이동 검사가 준비될 때까지 기다려요(최대 10초). 준비되지 않으면 false: 그 탭으로 이동하지 마세요 */
export async function waitGuarded(page: Page): Promise<boolean> {
  const f = readiness.get(page.context());
  return f ? f(page) : false;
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
  // 검사를 준비하는 중인 탭. 코드로 새 탭을 열면 waitGuarded 로 준비를 기다린 뒤에 이동해야 해요
  // (준비 전에 시작된 요청은 리다이렉트 단계를 CDP 로 잡을 수 없어서, 준비 전 이동은 막아요)
  const arming = new WeakMap<Page, Promise<boolean>>();
  readiness.set(ctx, async (page: Page) => {
    for (let i = 0; i < 40 && !guarded.has(page) && !arming.has(page); i++) await new Promise((r) => setTimeout(r, 25));
    if (guarded.has(page)) return true;
    let timer: NodeJS.Timeout | undefined;
    const ok = await Promise.race([arming.get(page) ?? Promise.resolve(false), new Promise<boolean>((r) => (timer = setTimeout(() => r(false), 10_000)))]);
    clearTimeout(timer);
    return ok && guarded.has(page);
  });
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
  const arm = (p: Page) => {
    const a = guard(id, p, blocked).then(() => {
      guarded.add(p);
      return true;
    });
    arming.set(
      p,
      a.catch(() => false),
    );
    return a;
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
  // 탭의 메인 화면 id = 탭(target) id 예요. Page.getFrameTree 는 첫 이동이 route 에서 멈춰 있는 동안 답하지 않아서
  // (새 탭을 열자마자 이동하는 경우) Target 정보로 얻어요
  const mainId = (await cdp.send("Target.getTargetInfo")).targetInfo.targetId;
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

/** 프로세스 목록 한 줄: pid 와 실행 인자 */
export type ProcInfo = { pid: number; args: string };

/**
 * 리뷰허브 프로필(data/browser/*)로 뜬 프로세스만 골라요. 윈도우는 인자에 따옴표가 붙고(경로에 공백 등)
 * 경로 대소문자를 구분하지 않아서, 따옴표를 빼고 비교해요.
 */
export function matchBrowserPids(procs: ProcInfo[], dataDir: string, win = process.platform === "win32"): number[] {
  const sep = win ? "\\" : "/";
  const base = dataDir.replace(/[\\/]+$/, "");
  let marker = `--user-data-dir=${base}${sep}browser${sep}`;
  if (win) marker = marker.replace(/\//g, "\\").toLowerCase();
  const pids: number[] = [];
  for (const p of procs) {
    if (!Number.isInteger(p.pid) || p.pid <= 0 || p.pid === process.pid) continue;
    let a = (p.args ?? "").replace(/"/g, "");
    if (win) a = a.replace(/\//g, "\\").toLowerCase();
    if (a.includes(marker)) pids.push(p.pid);
  }
  return pids;
}

/** 윈도우 PowerShell 출력(ConvertTo-Json) 해석: 프로세스가 하나면 배열이 아니라 객체로 와요 */
export function parseWinProcs(json: string): ProcInfo[] {
  const t = json.trim();
  if (!t) return [];
  const v = JSON.parse(t) as unknown;
  const arr = (Array.isArray(v) ? v : [v]) as { ProcessId?: unknown; CommandLine?: unknown }[];
  return arr.map((p) => ({ pid: Number(p?.ProcessId), args: typeof p?.CommandLine === "string" ? p.CommandLine : "" }));
}

/** 리뷰허브 프로필(data/browser/*)로 뜬 모든 브라우저 프로세스. 목록 확인 실패는 예외로 올려요(확인 불가) */
function browserProcs(execFileSync: typeof import("node:child_process").execFileSync) {
  let procs: ProcInfo[];
  if (process.platform === "win32") {
    // 윈도우 PC 설치: ps 가 없어서 PowerShell(윈도우 기본 포함)로 실행 인자까지 읽어요
    const out = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress"],
      { windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 30_000 },
    ).toString();
    procs = parseWinProcs(out);
  } else {
    procs = [];
    for (const line of execFileSync("ps", ["-eo", "pid=,args="], { maxBuffer: 64 * 1024 * 1024 }).toString().split("\n")) {
      const m = line.trim().match(/^(\d+)\s+(.*)$/);
      if (m) procs.push({ pid: Number(m[1]), args: m[2] });
    }
  }
  return matchBrowserPids(procs, DATA_DIR);
}

/**
 * 브라우저 닫기. 닫기를 요청하고(최대 ms), 성공·거부·지연과 상관없이 남은 브라우저 프로세스를 강제 종료한 뒤
 * 실제로 사라졌는지 확인해요. 사라졌으면 true, 남아 있으면 false, 확인할 수 없으면 예외.
 * 결과 판단과 잠금 해제는 cleanup.ts 의 finishBrowser 가 해요.
 */
/**
 * 남은 브라우저 프로세스를 강제 종료하고 모두 사라졌는지 확인해요. 사라졌으면 true, 남아 있으면 false.
 * 확인 자체가 안 되면(ps 실패 등) 예외. 브라우저는 서버 전체에서 하나라서, 잠금을 쥔 쪽만 불러요.
 */
export async function killLeftovers(stage: "precheck" | "finish" = "finish"): Promise<boolean> {
  // 시험 서버에서만: 누가(프로세스) 전체 정리를 불렀는지 기록해요 (잠금 미소유 호출 0회 확인용)
  if (process.env.REVIEWHUB_TEST_FAULTS === "1") fs.appendFileSync(path.join(DATA_DIR, "test-killcalls"), `${process.pid} ${stage}\n`);
  const { execFileSync } = await import("node:child_process");
  for (let i = 0; i < 25; i++) {
    const pids = browserProcs(execFileSync);
    if (!pids.length) break;
    for (const pid of pids) {
      try {
        // 윈도우에서는 SIGKILL 이 강제 종료(TerminateProcess)로 처리돼요
        process.kill(pid, "SIGKILL");
      } catch {
        /* 이미 종료 */
      }
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  if (stage === "finish" && testFault("check-throw")) throw new Error("시험: 종료 확인 중 오류");
  if (testFault(stage === "finish" ? "check-false" : "precheck-false")) return false;
  return browserProcs(execFileSync).length === 0;
}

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
  void closed; // 닫기가 성공해도 프로세스가 실제로 사라졌는지는 따로 확인해요
  void id;
  return killLeftovers();
}

/** 테스트 전용: 실제 검사 함수를 감싸서 실패를 흉내 낼 때 써요 */
export const guardRedirectsForTest: GuardFn = (id, page, blocked) => guardRedirects(id, page, blocked);
