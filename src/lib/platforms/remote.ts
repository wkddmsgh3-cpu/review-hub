import type { BrowserContext, CDPSession, Page } from "playwright-core";
import { checkNavigation, displayUrl, safeMessage, storableUrl } from "./guard";
import { closeOrKill, killLeftovers, launchContext, MOBILE, REMOTE, waitGuarded } from "./browser";
import { cleanupStuck, finishBrowser, stuckMessage } from "./cleanup";
import { acquireWithWait, holds, readLock, type LockInfo } from "./lock";
import { platform, type PlatformId } from "./registry";

/**
 * 로그인 창(원격 브라우저) 세션 관리. 웹 서버 프로세스 안에서만 써요.
 *  - 단계: queued(다른 작업 대기) → launching(브라우저 실행) → navigating(접속) → loaded(페이지 열림)
 *          → ready(로그인 입력칸 확인) / noInput(60초 안에 입력칸을 못 찾음, 창은 그대로)
 *          → loggedIn(로그인 쿠키 확인) / unconfirmed(입력칸은 사라졌지만 로그인 여부 미확인)
 *          / blocked(사이트가 막음) / error
 *  - 실패(error·blocked)하면 메시지만 남기고 브라우저·잠금은 바로 정리해요.
 *  - 유휴 만료는 사람이 한 조작(입력·클릭·스크롤·열기)만 기준이에요. 화면·상태 자동 요청은 연장하지 않아요.
 *  - 화면·입력·주소 저장은 모두 같은 '대상 탭'을 써요. 로그인 팝업이 열리면 팝업, 닫히면 원래 탭으로 돌아와요.
 *  - 이 창에서 오가는 데이터는 기록하지 않아요.
 */
export type Phase = "queued" | "launching" | "navigating" | "loaded" | "ready" | "noInput" | "loggedIn" | "unconfirmed" | "blocked" | "error";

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
  /** 정리 시작됨: 이후로는 새 작업(브라우저 실행 등)을 시작하지 않아요 */
  stopping: boolean;
  /** 실행 흐름 전체(잠금 대기 → 브라우저 실행 → 첫 이동) */
  run?: Promise<void>;
  /** 잠금 획득 시도. 정리는 이것이 끝나 소유 여부가 확정된 뒤에 시작해요 */
  acquiring?: Promise<LockInfo | null>;
  /** 브라우저 실행 작업. 정리할 때 이것이 끝나야 닫을 대상이 확정돼요 */
  launching?: Promise<BrowserContext | undefined>;
  /** 정리 작업(한 번만). 모든 종료 경로가 이것을 기다려요 */
  teardown?: Promise<void>;
};

const g = globalThis as unknown as {
  __sessions?: Map<PlatformId, Session>;
  __sessionNo?: number;
  __idleTimer?: NodeJS.Timeout;
  __closedWhy?: Map<PlatformId, { why: string; at: number }>;
};
g.__sessions ??= new Map();
g.__closedWhy ??= new Map();
const closedWhy = g.__closedWhy;
g.__sessionNo ??= 0;
const sessions = g.__sessions;

/** 사람 조작이 이만큼 없으면 창을 닫아요 (테스트용으로 REMOTE_IDLE_MS 로 바꿀 수 있어요) */
export const IDLE_MS = Number(process.env.REMOTE_IDLE_MS) || 10 * 60 * 1000;
const IDLE_CHECK_MS = Math.min(15_000, Math.max(1000, Math.floor(IDLE_MS / 10)));
const START_LIMIT_MS = 60_000;
const SHOT_TIMEOUT_MS = 10_000;

function setPhase(s: Session, phase: Phase, message = "") {
  // 실패(error·blocked)는 마지막 상태예요. 뒤늦게 끝난 작업이 이유 문구를 덮어쓰지 않게 해요
  if (s.closing || s.phase === "error" || s.phase === "blocked") return;
  s.phase = phase;
  s.message = message;
  if ((phase === "ready" || phase === "loggedIn") && !s.readyAt) s.readyAt = Date.now();
  // 실패하면 메시지는 남기고 자원 정리를 시작해요 (잠금은 정리가 끝난 뒤에 풀려요)
  if (phase === "error" || phase === "blocked") void teardown(s);
}

/** 정리 뒤에도 실행 흐름이 끝나지 않을 때 기다리는 최대 시간 (브라우저는 이미 종료된 상태) */
const RUN_SETTLE_MS = 30_000;

/**
 * 세션 정리. 닫기·실패·유휴·브라우저 종료 등 모든 경로가 이 한 작업을 기다려요.
 *  1) 새 작업 시작 금지 (stopping) → 잠금 대기 중이면 다음 확인(0.25초 안)에서 획득 시도를 멈춰요
 *  2) 획득 시도가 끝나 소유 여부가 확정될 때까지 기다려요. 잠금을 가진 적이 없으면(다른 작업을 기다리던 세션)
 *     브라우저를 띄운 적도 없으니 아무 프로세스도 건드리지 않고 끝내요 — 워커의 수집 브라우저를 보호해요
 *  2-1) 브라우저 실행이 진행 중이면 끝날 때까지 기다려서 닫을 대상을 확정
 *  3) 브라우저를 닫고, 닫기가 실패·지연되면 프로세스를 강제 종료하고 사라졌는지 확인
 *  4) 실행 흐름(run)이 끝나길 기다림
 *  5) 종료가 확인된 경우에만 잠금 해제 (finishBrowser). 확인 결과가 false 거나 확인 중 예외면
 *     잠금을 쥔 채 이유를 남기고 백그라운드에서 다시 확인해요 → 그동안 워커나 다음 세션이 브라우저를 띄우지 못해요
 */
function teardown(s: Session): Promise<void> {
  s.stopping = true;
  s.teardown ??= (async () => {
    const c = s.cdp;
    s.cdp = undefined;
    void c?.s.detach().catch(() => {}); // 멈춘 화면이면 끊기 요청에도 답하지 않아 기다리지 않아요
    if (s.acquiring) await s.acquiring.catch(() => null);
    if (!holds(s.owner)) {
      // 잠금 미소유: 정리 권한이 없어요. 종료·확인 작업을 시작하지 않아요
      s.ctx = undefined;
      s.pages = [];
      return;
    }
    let ctx = s.ctx;
    if (s.launching) ctx = (await s.launching.catch(() => undefined)) ?? ctx;
    s.ctx = undefined;
    s.pages = [];
    // 브라우저를 띄운 적 없어도(실행 실패 등) 남은 프로세스가 없는지 확인해요
    const verified = (async () => (ctx ? closeOrKill(ctx, s.id) : killLeftovers()))();
    verified.catch(() => {});
    if (s.run) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([s.run.catch(() => {}), new Promise((r) => (timer = setTimeout(r, RUN_SETTLE_MS)))]);
      clearTimeout(timer);
    }
    await finishBrowser(s.owner, s.id, () => verified);
  })();
  return s.teardown;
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

export async function closeSession(id: PlatformId, onlyNo?: number, why?: string) {
  const s = sessions.get(id);
  if (!s || (onlyNo !== undefined && s.no !== onlyNo)) return;
  if (why) closedWhy.set(id, { why, at: Date.now() });
  else closedWhy.delete(id);
  s.closing = true;
  sessions.delete(id);
  await teardown(s);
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
    stopping: false,
  };
  sessions.set(id, s);
  ensureIdleTimer();
  s.run = run(s).catch((e) => setPhase(s, "error", `열기 실패: ${safeMessage(e)}`));
  // 60초 제한: 페이지가 안 열렸으면 실패(정리), 열렸지만 입력칸을 못 찾았으면 noInput(창은 두고 이유+재시도 표시)
  setTimeout(() => {
    if (sessions.get(id) !== s || s.closing) return;
    if (["queued", "launching", "navigating"].includes(s.phase))
      setPhase(s, "error", "60초 안에 로그인 화면이 열리지 않았어요. 다시 시도해주세요");
    else if (s.phase === "loaded")
      setPhase(s, "noInput", "60초 안에 로그인 입력칸을 찾지 못했어요. 화면에서 로그인 버튼을 직접 눌러보거나 다시 시도해주세요");
  }, START_LIMIT_MS).unref?.();
  return s;
}

/** 닫혔거나 이미 실패한 세션 (기다리는 사이 상태가 바뀔 수 있어서 함수로 다시 읽어요) */
function stopped(s: Session) {
  return s.stopping || s.closing || s.phase === "error" || s.phase === "blocked";
}

async function run(s: Session) {
  const info = platform(s.id)!;
  s.acquiring = acquireWithWait(
    s.owner,
    s.id,
    "login",
    45_000,
    (busy) => {
      // 종료 확인 실패로 잠금이 붙잡혀 있으면 기다리지 않고 이유를 바로 보여줘요
      if (busy?.stuck) return setPhase(s, "error", stuckMessage(busy.stuck));
      setPhase(s, "queued", busy ? `리뷰 자동 수집(${platform(busy.platform)?.short ?? busy.platform})이 끝나길 기다리는 중이에요` : "");
    },
    () => stopped(s),
    250,
  );
  const lock = await s.acquiring;
  // 잠금은 여기서 풀지 않아요. 정리 작업(teardown)이 실행 흐름이 끝난 뒤에 풀어요
  if (stopped(s)) return;
  if (!lock) return setPhase(s, "error", "다른 작업이 브라우저를 쓰고 있어요. 잠시 후 다시 시도해주세요");

  setPhase(s, "launching");
  let blockedReason = "";
  // 확인과 시작을 같은 순간에: 정리가 시작됐으면 브라우저를 띄우지 않아요
  if (stopped(s)) return;
  s.launching = launchContext(s.id, {
    headless: false,
    onBlockedNavigation: (reason) => {
      blockedReason = reason;
      if (s.phase !== "error" && s.phase !== "blocked") s.message = `이동을 막았어요: ${reason}`;
    },
  });
  let ctx: BrowserContext | undefined;
  try {
    ctx = await s.launching;
  } catch (e) {
    // 실행 실패: launchContext 가 띄운 것은 스스로 정리해요. 잠금은 teardown 이 풀어요
    return setPhase(s, "error", `브라우저를 켜지 못했어요: ${safeMessage(e)}`);
  }
  if (!ctx) return;
  // 켜는 사이 닫기·60초 초과가 났으면 teardown 이 이 브라우저를 닫아요
  if (stopped(s)) return;
  s.ctx = ctx;
  ctx.on("close", () => {
    // 브라우저가 스스로 꺼짐(강제 종료 등): 실패로 표시하면 정리 작업이 잠금까지 풀어요
    if (!s.stopping && sessions.get(s.id) === s) setPhase(s, "error", "브라우저가 종료됐어요. 다시 열어주세요");
  });
  ctx.on("page", (p) => {
    // 로그인 팝업은 대상 탭으로 쌓고, 닫히면 원래 탭으로 돌아가요
    s.pages.push(p);
  });
  // PC 창: 직접 조작을 유휴 판단에 넣기 위해 입력 횟수 기록을 붙여요 (첫 이동 전에)
  if (!REMOTE) await ctx.addInitScript(DESKTOP_INPUT_SCRIPT).catch(() => {});
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  if (!(await waitGuarded(page))) return setPhase(s, "error", "이동 검사를 준비하지 못했어요. 다시 시도해주세요");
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
  // 시작 후 60초가 될 때까지 입력칸을 찾아요 (못 찾으면 60초 제한에서 noInput)
  await detectReady(s, Math.max(3000, START_LIMIT_MS - (Date.now() - s.startedAt) - 1000));
}

async function looksBlocked(page: Page) {
  const text = await page
    .evaluate(() => (document.body?.innerText || "").slice(0, 2000))
    .catch(() => "");
  return /Access Denied|비정상\s*(동작|접근)|접근이 (차단|제한)|Request blocked|Forbidden/i.test(text);
}

/** 이 플랫폼의 '로그인됨' 쿠키가 모두 있는지. 쿠키 이름을 확인하지 못한 플랫폼은 null(판단 불가) */
async function hasLoginMarker(s: Session): Promise<boolean | null> {
  const names = platform(s.id)?.loginCookies;
  if (!names?.length || !s.ctx) return null;
  const cookies = await s.ctx.cookies().catch(() => []);
  // 값은 읽지 않고 이름과 만료만 봐요
  const now = Date.now() / 1000;
  return names.every((n) => cookies.some((c) => c.name === n && (c.expires === -1 || c.expires > now)));
}

/**
 * 로그인 입력칸(비밀번호 칸)이 보이면 ready.
 * 주소만으로는 로그인 여부를 판단하지 않아요(배달앱은 첫 화면 주소 = 사장님 사이트 주소라서).
 * 로그인 쿠키가 확인되면 loggedIn, 입력칸이 있다가 사라졌는데 쿠키로 확인할 수 없으면 unconfirmed.
 */
async function detectReady(s: Session, waitMs: number) {
  const end = Date.now() + waitMs;
  while (!s.closing) {
    const p = targetPage(s);
    if (!p) return;
    const hasPw = await p
      .locator('input[type="password"]')
      .first()
      .isVisible()
      .catch(() => false);
    if (hasPw) {
      if (s.phase !== "ready") setPhase(s, "ready");
      return;
    }
    if ((await hasLoginMarker(s)) === true)
      return setPhase(s, "loggedIn", "로그인 쿠키가 확인됐어요. 실제로 리뷰를 가져올 수 있는지는 창을 닫고 '리뷰 가져오기'로 확인해주세요");
    if (Date.now() >= end) break;
    await new Promise((r) => setTimeout(r, 700));
  }
  if (s.closing) return;
  if (s.phase === "ready" || s.phase === "unconfirmed") {
    // 입력칸이 사라졌어요: 로그인했을 수도, 다른 화면(2단계 인증 등)일 수도 있어요
    const marker = await hasLoginMarker(s);
    setPhase(
      s,
      "unconfirmed",
      marker === false
        ? "아직 로그인이 확인되지 않았어요. 2단계 인증 화면이면 계속 진행해주세요"
        : "로그인됐는지 앱이 확인하지 못했어요. 창을 닫은 뒤 '리뷰 가져오기'로 확인해주세요",
    );
  }
}

/** 화면 캡처: 세션당 한 번에 하나만. 겹친 요청은 같은 결과를 나눠 받아요 */
export function capture(s: Session): Promise<Buffer> {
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
  // 사람이 한 조작만 유휴 시간을 연장해요
  s.lastActive = Date.now();
  // 화면이 멈춘 상태에서도 요청이 끝없이 기다리지 않게 15초 제한
  await withTimeout(doInput(s, cmd), 15_000, "화면이 응답하지 않아 조작을 끝내지 못했어요. 다시 시도해주세요");
  if (["loaded", "ready", "noInput", "unconfirmed"].includes(s.phase)) void detectReady(s, 3000);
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
    const c = closedWhy.get(id);
    return {
      open: false as const,
      busy: lock && lock.purpose === "sync" && !lock.stuck ? `리뷰 자동 수집 중(${platform(lock.platform)?.short ?? lock.platform})` : null,
      closed: c && Date.now() - c.at < 30 * 60 * 1000 ? c.why : null,
      cleanup: cleanupStuck(),
    };
  }
  // 상태 조회는 자동 요청이라 유휴 시간을 연장하지 않아요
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
    idleLeftMs: Math.max(0, IDLE_MS - (now - s.lastActive)),
    cleanup: cleanupStuck(),
  };
}

/**
 * PC 설치(원격 화면 아님)에서는 사람이 뜬 창을 직접 조작해서 input API 를 거치지 않아요.
 * 창 안(모든 프레임)의 클릭·터치·키 입력·스크롤을 세어 두었다가 유휴 검사 때 가져가요(가져가면 0으로).
 */
const DESKTOP_INPUT_SCRIPT = `(() => {
  if (window.__rhInputTake) return;
  let n = 0;
  const bump = () => { n++; };
  for (const t of ["pointerdown", "keydown", "wheel", "touchstart"]) window.addEventListener(t, bump, { capture: true, passive: true });
  Object.defineProperty(window, "__rhInputTake", { value: () => { const v = n; n = 0; return v; } });
})();`;

/** PC 창에서 지난 검사 뒤 사람 조작이 있었는지. 응답 없는 화면은 2초만 기다려요 */
async function desktopInput(s: Session): Promise<boolean> {
  const frames = s.pages.filter((p) => !p.isClosed()).flatMap((p) => p.frames());
  const counts = await Promise.all(
    frames.map((f) =>
      Promise.race([
        f.evaluate("typeof window.__rhInputTake === 'function' ? window.__rhInputTake() : 0").catch(() => 0),
        new Promise((r) => setTimeout(() => r(0), 2000)),
      ]),
    ),
  );
  return counts.some((v) => Number(v) > 0);
}

/** 유휴 만료: 사람 조작이 IDLE_MS(기본 10분) 동안 없으면 창을 닫고 잠금을 풀어요 (실패 세션은 메시지만 남아 있다가 같이 정리) */
function ensureIdleTimer() {
  if (g.__idleTimer) return;
  let busy = false;
  g.__idleTimer = setInterval(() => {
    if (busy) return;
    busy = true;
    void (async () => {
      for (const s of [...sessions.values()]) {
        // PC 창: 창을 직접 조작한 것도 사람 조작으로 쳐요
        if (!REMOTE && s.ctx && !s.stopping && (await desktopInput(s).catch(() => false))) s.lastActive = Date.now();
        if (sessions.get(s.id) === s && Date.now() - s.lastActive > IDLE_MS)
          void closeSession(s.id, s.no, `${Math.round(IDLE_MS / 60000)}분 동안 조작이 없어 로그인 창을 자동으로 닫았어요`);
      }
    })().finally(() => {
      busy = false;
    });
  }, IDLE_CHECK_MS);
  g.__idleTimer.unref?.();
}
