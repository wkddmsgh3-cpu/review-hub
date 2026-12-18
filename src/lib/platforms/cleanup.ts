import { log } from "../db";
import { killLeftovers } from "./browser";
import { safeMessage } from "./guard";
import { holds, markStuck, readLock, releaseLock, type StuckInfo } from "./lock";

/**
 * 브라우저를 다 쓴 뒤의 공통 마무리. 로그인 창·리뷰 수집·실행(초기화) 실패 모두 여기를 거쳐요.
 *
 *  - 브라우저 프로세스가 모두 사라진 것을 확인한 뒤에만 잠금을 풀어요.
 *  - 확인 결과가 '남아 있음'(false)이거나 확인 중 예외가 나면 잠금을 그대로 쥐고(=새 브라우저 실행 차단)
 *    이유를 잠금 메모에 남겨요. 화면은 이 메모를 보고 원인과 '종료 다시 확인' 버튼을 보여줘요.
 *  - 기다리는 요청은 없어요(무기한 대기 없음). 대신 백그라운드에서 다시 확인해요:
 *    처음 5분은 15초마다, 그 뒤로는 1분마다. 확인되면 그때 한 번만 잠금을 풀어요.
 *  - 그래도 안 풀리면 관리자 복구: 서버에서 남은 브라우저를 확인하고 서비스를 재시작해요
 *    (docs/security-check.md 7번). 프로세스가 끝나면 운영체제가 잠금을 풀고, 다음 실행 전에 남은 브라우저를 다시 확인해요.
 */
const RECHECK_MS = Number(process.env.REMOTE_RECHECK_MS) || 15_000;
const FAST_TRIES = Math.max(1, Math.round((5 * 60_000) / RECHECK_MS));
const SLOW_MS = 60_000;

type Stuck = { owner: string; platform: string; info: StuckInfo; timer?: NodeJS.Timeout; inflight?: Promise<boolean> };
const g = globalThis as unknown as { __stuck?: Map<string, Stuck> };
g.__stuck ??= new Map();
const stuck = g.__stuck;

export type CheckResult = { ok: true } | { ok: false; reason: string };

async function check(verify: () => Promise<boolean>): Promise<CheckResult> {
  try {
    return (await verify()) ? { ok: true } : { ok: false, reason: "브라우저 프로세스가 남아 있어요" };
  } catch (e) {
    return { ok: false, reason: `종료 확인 중 오류가 났어요 (${safeMessage(e)})` };
  }
}

function release(owner: string, how: string) {
  const st = stuck.get(owner);
  if (st?.timer) clearTimeout(st.timer);
  stuck.delete(owner);
  releaseLock(owner);
  if (st) log("lock", "info", `브라우저 종료 확인 후 잠금 해제 (${how}, ${st.info.attempts}회 재확인)`);
}

function schedule(st: Stuck) {
  const delay = st.info.attempts < FAST_TRIES ? RECHECK_MS : SLOW_MS;
  st.info = { ...st.info, nextCheckAt: Date.now() + delay };
  markStuck(st.owner, st.info);
  st.timer = setTimeout(() => void recheck(st.owner, "자동"), delay);
  st.timer.unref?.();
}

/**
 * 브라우저 마무리. verify 는 '닫고 남은 프로세스가 없는지 확인'하는 함수예요(false·예외 = 확인 실패).
 * 확인되면 잠금을 풀고 true. 확인이 안 되면 잠금을 쥔 채 재확인을 예약하고 false.
 */
export async function finishBrowser(owner: string, platform: string, verify: () => Promise<boolean>): Promise<boolean> {
  // 잠금을 가진 쪽만 브라우저를 정리해요. 소유자가 아니면 종료·확인을 아예 시작하지 않아요
  if (!holds(owner)) return true;
  const r = await check(verify);
  if (r.ok) {
    release(owner, "정상");
    return true;
  }
  const st: Stuck = { owner, platform, info: { reason: r.reason, since: Date.now(), attempts: 0, nextCheckAt: 0 } };
  stuck.set(owner, st);
  log("lock", "error", `브라우저 종료를 확인하지 못해 잠금을 유지해요: ${r.reason}`);
  schedule(st);
  return false;
}

/** 남은 브라우저를 다시 정리·확인. 확인되면 잠금을 한 번 풀어요. 같은 owner 의 재확인은 겹치지 않아요 */
export function recheck(owner: string, how: string): Promise<boolean> {
  const st = stuck.get(owner);
  if (!st) return Promise.resolve(true);
  if (st.inflight) return st.inflight;
  if (st.timer) clearTimeout(st.timer);
  st.inflight = (async () => {
    const r = await check(killLeftovers);
    st.inflight = undefined;
    if (stuck.get(owner) !== st) return true;
    st.info = { ...st.info, attempts: st.info.attempts + 1 };
    if (r.ok) {
      release(owner, how);
      return true;
    }
    st.info = { ...st.info, reason: r.reason };
    schedule(st);
    return false;
  })();
  return st.inflight;
}

/** 이 프로세스가 붙잡고 있는 잠금을 지금 다시 확인. 다른 프로세스(워커)가 쥔 경우는 그쪽이 스스로 재확인해요 */
export async function recheckLocal() {
  const owners = [...stuck.keys()];
  const results = await Promise.all(owners.map((o) => recheck(o, "수동")));
  return { checked: owners.length, released: results.filter(Boolean).length };
}

/** 화면 안내용: 종료 확인 실패로 잠금이 붙잡혀 있으면 그 정보 */
export function cleanupStuck() {
  const l = readLock();
  if (!l?.stuck) return null;
  return { platform: l.platform, purpose: l.purpose, ...l.stuck };
}

export function stuckMessage(st: { reason: string }) {
  return `이전 브라우저가 꺼졌는지 확인하지 못해서 새 작업을 막아뒀어요 (${st.reason}). 자동으로 다시 확인하고 있어요. 연결 화면의 '종료 다시 확인'을 누르거나, 계속되면 서버를 재시작해주세요`;
}
