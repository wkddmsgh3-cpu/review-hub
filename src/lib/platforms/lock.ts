import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { DATA_DIR } from "../db";

/**
 * 서버 전체에서 브라우저(Chromium)는 한 번에 하나만 띄워요. 웹 서버와 워커가 다른 프로세스라서
 * 운영체제 파일 잠금으로 나눠 써요.
 *
 *  - 잠금 자체: data/browser-lock.db 에 SQLite 'BEGIN EXCLUSIVE' 트랜잭션을 열어 둔 동안이 잠금이에요.
 *    운영체제(fcntl) 잠금이라 얻기·풀기가 원자적이고, 주인 프로세스가 죽으면(강제 종료 포함) 커널이 바로 풀어요.
 *    그래서 '오래된 잠금 지우기'가 없어요. 아무도 다른 주인의 잠금을 지우거나 덮어쓰지 않아요.
 *  - 같은 프로세스 안(웹 서버의 로그인 창 vs 수동 수집)에서도 연결이 따로라 서로 막혀요.
 *  - 누가 쓰는 중인지(data/browser-lock.info)는 화면 안내용 메모일 뿐이고, 잠금 판단에는 쓰지 않아요.
 *    임시 파일에 쓰고 rename 으로 한 번에 바꿔서, 읽는 쪽이 반쯤 쓰인 내용을 보지 않아요.
 *  - 이 파일들은 서버가 켜져 있을 때 지우면 안 돼요.
 */
export type Purpose = "login" | "sync";
/** 브라우저 종료를 확인하지 못해 잠금을 붙잡아 둔 상태 (안내용) */
export type StuckInfo = { reason: string; since: number; attempts: number; nextCheckAt: number };
export type LockInfo = { owner: string; pid: number; platform: string; purpose: Purpose; at: number; stuck?: StuckInfo };

const LOCK_DB = path.join(DATA_DIR, "browser-lock.db");
const INFO_FILE = path.join(DATA_DIR, "browser-lock.info");

type Held = { db: Database.Database; info: LockInfo };
const g = globalThis as unknown as { __locks?: Map<string, Held>; __lockExitHook?: boolean };
g.__locks ??= new Map();
const held = g.__locks;

function writeInfo(info: LockInfo | null) {
  const tmp = `${INFO_FILE}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    fs.writeFileSync(tmp, info ? JSON.stringify(info) : "", { mode: 0o600 });
    fs.renameSync(tmp, INFO_FILE);
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* 없음 */
    }
  }
}

/** 지금 잠금을 쓰는 작업 (안내용). 메모가 깨졌거나 없으면 null */
export function readLock(): LockInfo | null {
  try {
    const v = JSON.parse(fs.readFileSync(INFO_FILE, "utf8")) as LockInfo;
    return v && typeof v.owner === "string" ? v : null;
  } catch {
    return null;
  }
}

/** 잠금을 얻으면 LockInfo, 다른 주인이 쓰는 중이면 null. 같은 owner 가 다시 부르면 그대로 돌려줘요 */
export function tryAcquire(owner: string, platform: string, purpose: Purpose): LockInfo | null {
  const mine = held.get(owner);
  if (mine) return mine.info;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new Database(LOCK_DB, { timeout: 0 });
  try {
    db.pragma("journal_mode = DELETE");
    db.exec("CREATE TABLE IF NOT EXISTS lock (x INTEGER)");
  } catch {
    // 다른 주인이 EXCLUSIVE 로 잡고 있으면 여기서도 SQLITE_BUSY 가 나요
    db.close();
    return null;
  }
  try {
    db.exec("BEGIN EXCLUSIVE");
  } catch (e) {
    db.close();
    if ((e as { code?: string }).code?.startsWith("SQLITE_BUSY") || (e as { code?: string }).code?.startsWith("SQLITE_LOCKED")) return null;
    throw e;
  }
  try {
    fs.chmodSync(LOCK_DB, 0o600);
  } catch {
    /* 권한 변경 실패는 무시 */
  }
  const info: LockInfo = { owner, pid: process.pid, platform, purpose, at: Date.now() };
  held.set(owner, { db, info });
  writeInfo(info);
  return info;
}

/** 정리 실패로 잠금을 계속 쥐고 있다는 안내를 남겨요 (잠금 자체는 그대로). null 이면 안내를 지워요 */
export function markStuck(owner: string, stuck: StuckInfo | null) {
  const h = held.get(owner);
  if (!h) return;
  h.info = stuck ? { ...h.info, stuck } : { ...h.info, stuck: undefined };
  writeInfo(h.info);
}

/** 이 프로세스가 owner 로 잠금을 쥐고 있는지 */
export function holds(owner: string) {
  return held.has(owner);
}

export function releaseLock(owner: string) {
  const h = held.get(owner);
  if (!h) return;
  held.delete(owner);
  // 메모를 먼저 지우고 잠금을 풀어요 (풀린 뒤에 지우면 다음 주인의 메모를 지울 수 있어요)
  if (readLock()?.owner === owner) writeInfo(null);
  try {
    h.db.exec("ROLLBACK");
  } catch {
    /* 이미 풀림 */
  }
  try {
    h.db.close();
  } catch {
    /* 이미 닫힘 */
  }
}

if (!g.__lockExitHook) {
  g.__lockExitHook = true;
  process.on("exit", () => {
    for (const o of [...held.keys()]) releaseLock(o);
  });
}

export async function acquireWithWait(
  owner: string,
  platform: string,
  purpose: Purpose,
  waitMs: number,
  onWait?: (busy: LockInfo | null) => void,
  cancelled?: () => boolean,
  pollMs = 1000,
): Promise<LockInfo | null> {
  const end = Date.now() + waitMs;
  for (;;) {
    if (cancelled?.()) return null;
    const got = tryAcquire(owner, platform, purpose);
    if (got) return got;
    if (Date.now() >= end) return null;
    onWait?.(readLock());
    await new Promise((r) => setTimeout(r, pollMs));
  }
}
