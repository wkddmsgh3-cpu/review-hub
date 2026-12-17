import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../db";

/**
 * 서버 전체에서 브라우저(Chromium)는 한 번에 하나만 띄워요.
 * 웹 서버와 워커가 다른 프로세스라서, data/browser.lock 파일로 잠금을 나눠 써요.
 *  - 잠금 파일에는 누가(pid·시작시각), 무엇을(platform·purpose) 하는지만 적어요. 비밀값은 없어요.
 *  - 주인이 죽었거나(비정상 종료) 오래 갱신이 없으면(유휴 만료) 다른 프로세스가 가져갈 수 있어요.
 *  - 풀기·갱신은 잠금 주인만 할 수 있어요.
 */
export type Purpose = "login" | "sync";
export type LockInfo = {
  owner: string;
  pid: number;
  pstart: string;
  platform: string;
  purpose: Purpose;
  at: number;
  touched: number;
};

const LOCK_FILE = path.join(DATA_DIR, "browser.lock");
/** 이 시간 동안 갱신이 없으면 주인이 살아 있어도 버려진 잠금으로 봐요 (로그인 창 유휴 종료 10분보다 넉넉하게) */
export const STALE_MS = 20 * 60 * 1000;

function procStart(pid: number): string {
  try {
    // /proc/<pid>/stat 22번째 값 = 프로세스 시작 시각. pid 재사용을 구별하려고 같이 저장해요
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? "";
  } catch {
    return "";
  }
}

const SELF_START = procStart(process.pid);

function alive(info: LockInfo) {
  try {
    process.kill(info.pid, 0);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ESRCH") return false;
  }
  const now = procStart(info.pid);
  return !info.pstart || !now || now === info.pstart;
}

export function readLock(): LockInfo | null {
  try {
    return JSON.parse(fs.readFileSync(LOCK_FILE, "utf8")) as LockInfo;
  } catch {
    return null;
  }
}

function isStale(info: LockInfo) {
  return !alive(info) || Date.now() - info.touched > STALE_MS;
}

/** 잠금을 얻으면 LockInfo, 다른 주인이 쓰는 중이면 null */
export function tryAcquire(owner: string, platform: string, purpose: Purpose): LockInfo | null {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const info: LockInfo = { owner, pid: process.pid, pstart: SELF_START, platform, purpose, at: Date.now(), touched: Date.now() };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(LOCK_FILE, JSON.stringify(info), { flag: "wx", mode: 0o600 });
      return info;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const cur = readLock();
      if (cur && cur.owner === owner) return cur;
      if (cur && !isStale(cur)) return null;
      // 버려진 잠금(주인 종료·유휴 만료·깨진 파일)은 지우고 한 번 더 시도
      try {
        fs.unlinkSync(LOCK_FILE);
      } catch {
        /* 다른 프로세스가 먼저 지웠으면 그대로 진행 */
      }
    }
  }
  return null;
}

export function touchLock(owner: string) {
  const cur = readLock();
  if (!cur || cur.owner !== owner) return false;
  cur.touched = Date.now();
  fs.writeFileSync(LOCK_FILE, JSON.stringify(cur), { mode: 0o600 });
  return true;
}

export function releaseLock(owner: string) {
  const cur = readLock();
  if (cur && cur.owner === owner) {
    try {
      fs.unlinkSync(LOCK_FILE);
    } catch {
      /* 이미 없음 */
    }
  }
}

/** 이 프로세스가 가진 잠금을 프로세스 종료 때 풀어요 (정상 종료). 비정상 종료는 pid 확인으로 복구돼요 */
const held = new Set<string>();
export function remember(owner: string) {
  held.add(owner);
}
export function forget(owner: string) {
  held.delete(owner);
}
const g = globalThis as unknown as { __lockExitHook?: boolean };
if (!g.__lockExitHook) {
  g.__lockExitHook = true;
  process.on("exit", () => {
    for (const o of held) releaseLock(o);
  });
}

export async function acquireWithWait(
  owner: string,
  platform: string,
  purpose: Purpose,
  waitMs: number,
  onWait?: (busy: LockInfo | null) => void,
): Promise<LockInfo | null> {
  const end = Date.now() + waitMs;
  for (;;) {
    const got = tryAcquire(owner, platform, purpose);
    if (got) return got;
    if (Date.now() >= end) return null;
    onWait?.(readLock());
    await new Promise((r) => setTimeout(r, 1000));
  }
}
