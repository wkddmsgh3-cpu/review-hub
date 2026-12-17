import type { BrowserContext, CDPSession, Page } from "playwright-core";
import { checkNavigation, displayUrl, safeMessage, storableUrl } from "./guard";
import { closeOrKill, launchContext, MOBILE, REMOTE } from "./browser";
import { acquireWithWait, forget, readLock, releaseLock, remember, touchLock } from "./lock";
import { platform, type PlatformId } from "./registry";

/**
 * 로그인 창(원격 브라우저) 세션 관리. 웹 서버 프로세스 안에서만 써요.
 *  - 단계: queued(다른 작업 대기) → launching(브라우저 실행) → navigating(접속) → loaded(페이지 열림)
 *          → ready(로그인 입력칸 확인) / loggedIn(이미 로그인됨) / blocked(사이트가 막음) / error
 *  - 화면·입력·주소 저장은 모두 같은 '대상 탭'을 써요. 로그인 팝업이 열리면 팝업, 닫히면 원래 탭으로 돌아와요.
 *  - 이 창에서 오가는 데이터는 기록하지 않아요.
 */
export type Phase = "queued" | "launching" | "navigating" | "loaded" | "ready" | "loggedIn" | "blocked" | "error";

type Session = {
  no: number;
  id: PlatformId;
  owner: string;
  ctx?: BrowserContext;
  pages: Page[];
  phase: Phase;
  message: string;
  startedAt: number;
  firstFrameAt?: number;
  readyAt?: number;
  lastActive: number;
  closing: boolean;
  shot?: Promise<Buffer>;
  cdp?: { page: Page; s: CDPSession };
  slowShots: number;
};

const g = globalThis as unknown as { __sessions?: Map<PlatformId, Session>; __sessionNo?: number; __idleTimer?: NodeJS.Timeout };
g.__sessions ??= new Map();
g.__sessionNo ??= 0;
const sessions = g.__sessions;

export const IDLE_MS = 10 * 60 * 1000;
const START_LIMIT_MS = 60_000;
const SHOT_TIMEOUT_MS = 10_000;

function setPhase(s: Session, phase: Phase, message = "") {
  if (s.closing) return;
  s.phase = phase;
  s.message = message;
  if ((phase === "ready" || phase === "loggedIn") && !s.readyAt) s.readyAt = Date.now();
}

export function targetPage(s: Session): Page | null {
  while (s.pages.length && s.pages[s.pages.length - 1].isClosed()) s.pages.pop();
  return s.pages[s.pages.length - 1] ?? null;
}

export function getSession(id: PlatformId) {
  return sessions.get(id) ?? null;
}

export function anyOpen() {
  return [...sessions.values()].some((s) => !s.closing);
}

export async function closeSession(id: PlatformId, onlyNo?: number) {
  const s = sessions.get(id);
  if (!s || (onlyNo !== undefined && s.no !== onlyNo)) return;
  s.closing = true;
  sessions.delete(id);
  void s.cdp?.s.detach().catch(() => {}); // 멈춘 화면이면 응답이 없을 수 있어 기다리지 않아요
  if (s.ctx) await closeOrKill(s.ctx, s.id);
  releaseLock(s.owner);
  forget(s.owner);
}

/** 로그인 창 열기. 이미 열려 있으면 그 세션을 그대로 써요 (연타해도 브라우저는 하나) */
export function startLogin(id: PlatformId): Session {
  const cur = sessions.get(id);
  if (cur && !cur.closing && cur.phase !== "error" && cur.phase !== "blocked") {
    cur.lastActive = Date.now();
    return cur;
  }
  if (cur) void closeSession(id);
  // 다른 플랫폼 로그인 창은 닫아요 (서버 전체 브라우저 1개)
  for (const other of [...sessions.keys()]) if (other !== id) void closeSession(other);

  const no = ++g.__sessionNo!;
  const s: Session = {
    no,
    id,
    owner: `login:${process.pid}:${id}:${no}`,
    pages: [],
    phase: "queued",
    message: "",
    startedAt: Date.now(),
    lastActive: Date.now(),
    closing: false,
    slowShots: 0,
  };
  sessions.set(id, s);
  ensureIdleTimer();
  void run(s).catch((e) => setPhase(s, "error", `열기 실패: ${safeMessage(e)}`));
  // 60초 안에 페이지가 열리지 않으면 실패로 표시하고 재시도할 수 있게 해요
  setTimeout(() => {
    if (sessions.get(id) === s && ["queued", "launching", "navigating"].includes(s.phase)) {
      setPhase(s, "error", "60초 안에 로그인 화면이 열리지 않았어요. 다시 시도해주세요");
      if (s.ctx) void closeOrKill(s.ctx, s.id);
    }
  }, START_LIMIT_MS);
  return s;
}

async function run(s: Session) {
  const info = platform(s.id)!;
  const lock = await acquireWithWait(s.owner, s.id, "login", 45_000, (busy) => {
    setPhase(s, "queued", busy ? `리뷰 자동 수집(${platform(busy.platform)?.short ?? busy.platform})이 끝나길 기다리는 중이에요` : "");
  });
  if (s.closing) return releaseLock(s.owner);
  if (!lock) return setPhase(s, "error", "다른 작업이 브라우저를 쓰고 있어요. 잠시 후 다시 시도해주세요");
  remember(s.owner);

  setPhase(s, "launching");
  let blockedReason = "";
  const ctx = await launchContext(s.id, {
    headless: false,
    onBlockedNavigation: (reason) => {
      blockedReason = reason;
      s.message = `이동을 막았어요: ${reason}`;
    },
  });
  if (s.closing) return void ctx.close().catch(() => {});
  s.ctx = ctx;
  ctx.on("close", () => {
    if (!s.closing && sessions.get(s.id) === s) setPhase(s, "error", "브라우저가 종료됐어요. 다시 열어주세요");
    releaseLock(s.owner);
    forget(s.owner);
  });
  ctx.on("page", (p) => {
    // 로그인 팝업은 대상 탭으로 쌓고, 닫히면 원래 탭으로 돌아가요
    s.pages.push(p);
  });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  if (!s.pages.includes(page)) s.pages.unshift(page);

  setPhase(s, "navigating");
  let res;
  try {
    res = await page.goto(info.homeUrl, { waitUntil: "commit", timeout: 40_000 });
  } catch (e) {
    if (blockedReason) return setPhase(s, "error", `시작 주소가 허용되지 않았어요: ${blockedReason}`);
    const code = /net::(ERR_[A-Z_]+)/.exec(String((e as Error)?.message))?.[1];
    return setPhase(
      s,
      "error",
      code
        ? `서버가 ${new URL(info.homeUrl).hostname} 에 접속하지 못했어요 (${code}). 서버 인터넷 연결을 확인하고 다시 시도해주세요`
        : `접속 실패: ${safeMessage(e)}`,
    );
  }
  const status = res?.status() ?? 0;
  await page.waitForLoadState("domcontentloaded", { timeout: 25_000 }).catch(() => {});
  if (status >= 400 || (await looksBlocked(page))) {
    return setPhase(s, "blocked", `사이트가 접속을 막았어요${status >= 400 ? ` (HTTP ${status})` : ""}. 서버 IP가 차단됐을 수 있어요`);
  }
  setPhase(s, "loaded", "로그인 입력칸을 찾는 중이에요");
  await detectReady(s, 15_000);
}

async function looksBlocked(page: Page) {
  const text = await page
    .evaluate(() => (document.body?.innerText || "").slice(0, 2000))
    .catch(() => "");
  return /Access Denied|비정상\s*(동작|접근)|접근이 (차단|제한)|Request blocked|Forbidden/i.test(text);
}

/** 로그인 입력칸(비밀번호 칸)이 보이면 ready, 사장님 사이트 안이면 loggedIn */
async function detectReady(s: Session, waitMs: number) {
  const info = platform(s.id)!;
  const ownerHost = new URL(info.ownerUrl).hostname;
  const end = Date.now() + waitMs;
  while (Date.now() < end && !s.closing) {
    const p = targetPage(s);
    if (!p) return setPhase(s, "error", "창이 닫혔어요. 다시 열어주세요");
    const hasPw = await p
      .locator('input[type="password"]')
      .first()
      .isVisible()
      .catch(() => false);
    if (hasPw) return setPhase(s, "ready");
    try {
      const u = new URL(p.url());
      if (u.hostname === ownerHost && !/login|signin|auth/i.test(u.pathname)) return setPhase(s, "loggedIn", "이미 로그인돼 있어요");
    } catch {
      /* about:blank 등 */
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  if (s.phase === "loaded") setPhase(s, "loaded", "로그인 입력칸을 찾지 못했어요. 화면을 보고 직접 이동해주세요");
}

/** 화면 캡처: 세션당 한 번에 하나만. 겹친 요청은 같은 결과를 나눠 받아요 */
export function capture(s: Session): Promise<Buffer> {
  s.lastActive = Date.now();
  if (s.shot) return s.shot;
  let cdpUsed: { page: Page; s: CDPSession } | undefined;
  const work = (async () => {
    const page = targetPage(s);
    if (!page) throw new Error("열린 창이 없어요");
    if (s.cdp && s.cdp.page !== page) {
      void s.cdp.s.detach().catch(() => {});
      s.cdp = undefined;
    }
    if (!s.cdp) s.cdp = { page, s: await page.context().newCDPSession(page) };
    cdpUsed = s.cdp;
    const { data } = await s.cdp.s.send("Page.captureScreenshot", { format: "jpeg", quality: 45, optimizeForSpeed: true });
    return Buffer.from(data, "base64");
  })();
  const p = withTimeout(work, SHOT_TIMEOUT_MS, "화면 응답 없음").then(
    (buf) => {
      s.firstFrameAt ??= Date.now();
      s.slowShots = 0;
      return buf;
    },
    (e) => {
      // 연결 준비·캡처 어느 단계에서 멈췄든, CDP 연결을 끊어서 남은 작업을 정리해요
      const c = cdpUsed ?? s.cdp;
      if (c) void c.s.detach().catch(() => {}); // 기다리지 않음: 멈춘 화면은 끊기 요청에도 답하지 않아요
      if (s.cdp === c) s.cdp = undefined;
      s.slowShots++;
      // 첫 화면 이후에 멈춰도 실패로 표시해서 다시 시도 버튼이 나오게 해요
      if (s.slowShots >= 3 && s.phase !== "error" && s.phase !== "blocked") setPhase(s, "error", "화면이 30초 넘게 응답하지 않아요. 다시 시도해주세요");
      throw e;
    },
  );
  s.shot = p;
  void p.catch(() => {}).finally(() => {
    if (s.shot === p) s.shot = undefined;
  });
  return p;
}

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, rej) => (timer = setTimeout(() => rej(new Error(message)), ms))),
  ]).finally(() => clearTimeout(timer));
}

export type InputCmd = { kind: string; x?: number; y?: number; text?: string; key?: string; dy?: number };

/** 원격 조작. 입력값은 브라우저에 바로 넣고 어디에도 남기지 않아요 */
export async function input(s: Session, cmd: InputCmd) {
  s.lastActive = Date.now();
  // 화면이 멈춘 상태에서도 요청이 끝없이 기다리지 않게 15초 제한
  await withTimeout(doInput(s, cmd), 15_000, "화면이 응답하지 않아 조작을 끝내지 못했어요. 다시 시도해주세요");
  if (s.phase === "loaded" || s.phase === "ready") void detectReady(s, 3000);
}

async function doInput(s: Session, cmd: InputCmd) {
  const page = targetPage(s);
  if (!page) throw new Error("열린 창이 없어요");
  const vp = page.viewportSize() ?? MOBILE.viewport;
  const px = Math.min(1, Math.max(0, cmd.x ?? 0.5)) * vp.width;
  const py = Math.min(1, Math.max(0, cmd.y ?? 0.5)) * vp.height;
  switch (cmd.kind) {
    case "click":
      if (REMOTE) await page.touchscreen.tap(px, py);
      else await page.mouse.click(px, py);
      break;
    case "type":
      await page.keyboard.type(String(cmd.text ?? "").slice(0, 200), { delay: 20 });
      break;
    case "key":
      if (!["Enter", "Backspace", "Tab"].includes(cmd.key ?? "")) throw new Error("지원하지 않는 키예요");
      await page.keyboard.press(cmd.key!);
      break;
    case "scroll": {
      // 손가락을 댄 위치에서 한 번만 스크롤 (안쪽 스크롤 영역도 움직여요)
      const dy = Math.max(-3000, Math.min(3000, Number(cmd.dy) || 400));
      await page.mouse.move(px, py).catch(() => {});
      await page.mouse.wheel(0, dy);
      break;
    }
    case "back":
      await page.goBack({ timeout: 15_000 }).catch(() => {});
      break;
    case "goto": {
      const c = checkNavigation(s.id, String(cmd.text ?? "").trim());
      if (!c.ok) throw new Error(c.reason);
      await page.goto(c.url.toString(), { waitUntil: "commit", timeout: 30_000 }).catch(() => {
        throw new Error("페이지를 열지 못했어요. 주소를 확인하고 다시 시도해주세요");
      });
      break;
    }
    default:
      throw new Error("알 수 없는 조작");
  }
}

/** 지금 대상 탭의 주소를 리뷰 페이지로 저장할 수 있는 형태로 (허용 도메인·https만) */
export function savableCurrentUrl(s: Session) {
  const page = targetPage(s);
  const u = page?.url();
  if (!u) throw new Error("열린 창이 없어요. 로그인 창을 먼저 열어주세요");
  const c = checkNavigation(s.id, u);
  if (!c.ok) throw new Error(c.reason);
  return storableUrl(u);
}

export function statusOf(id: PlatformId) {
  const s = sessions.get(id);
  if (!s) {
    const lock = readLock();
    return { open: false as const, busy: lock && lock.purpose === "sync" ? `리뷰 자동 수집 중(${platform(lock.platform)?.short ?? lock.platform})` : null };
  }
  s.lastActive = Date.now();
  const now = Date.now();
  return {
    open: true as const,
    no: s.no,
    phase: s.phase,
    message: s.message,
    elapsedMs: now - s.startedAt,
    firstFrameMs: s.firstFrameAt ? s.firstFrameAt - s.startedAt : null,
    readyMs: s.readyAt ? s.readyAt - s.startedAt : null,
    url: displayUrl(targetPage(s)?.url()),
    popup: s.pages.filter((p) => !p.isClosed()).length > 1,
  };
}

/** 유휴 만료: 10분 동안 화면·입력·상태 요청이 없으면 창을 닫고 잠금을 풀어요. 쓰는 동안엔 잠금 갱신 */
function ensureIdleTimer() {
  if (g.__idleTimer) return;
  g.__idleTimer = setInterval(() => {
    for (const s of [...sessions.values()]) {
      if (Date.now() - s.lastActive > IDLE_MS) void closeSession(s.id, s.no);
      else touchLock(s.owner);
    }
  }, 30_000);
  g.__idleTimer.unref?.();
}
