// 시작 중 취소·종료 지연·실패 직후 재시도·플랫폼 전환에서 '이전 실행이 끝나기 전에 잠금이 풀리는' 틈이 없는지.
// 실제 Chromium 을 쓰고, 실행은 감싼 스크립트로 일부러 늦추고(SLOW_LAUNCH초), 종료는 프로세스를 멈춰(SIGSTOP) 늦춰요.
// 다른 프로세스(이 테스트 = 워커 역할)가 0.2초마다 잠금을 잡아보고, 잡히는 순간 브라우저 프로세스가 남아 있으면 실패.
// 사용: TEST_DIR=... [EGRESS_UPSTREAM=...] node tests/remote-login/lifecycletest.mjs
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(`${process.cwd()}/package.json`);
const Database = require("better-sqlite3");
const S = process.env.TEST_DIR || "/tmp/review-hub-test";
const DATA = `${S}/lcdata`;
const PORT = process.env.PORT || "3060";
const SLOW = Number(process.env.SLOW_LAUNCH || 6);
fs.rmSync(DATA, { recursive: true, force: true });
fs.mkdirSync(DATA, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REAL = execSync("find /opt/pw-browsers -path '*chromium-*' -name chrome -type f | head -1").toString().trim();
const WRAP = `${S}/slow-chrome.sh`;
fs.writeFileSync(WRAP, `#!/bin/sh\nsleep ${SLOW}\nexec "${REAL}" "$@"\n`, { mode: 0o755 });
const env = { ...process.env, DATA_DIR: DATA, REMOTE_BROWSER: "1", BROWSER_PATH: WRAP, APP_PASSWORD: "testpw" };
const srv = spawn("npx", ["next", "start", "-p", PORT], { env, stdio: ["ignore", fs.openSync(`${S}/srv-lc.log`, "w"), fs.openSync(`${S}/srv-lc.log`, "a")], detached: true });
const base = `http://localhost:${PORT}`;
for (let i = 0; i < 80; i++) { try { if ((await fetch(`${base}/login`)).ok) break; } catch {} await sleep(500); }
const cookie = ((await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"password":"testpw"}' })).headers.get("set-cookie") || "").split(";")[0];
const H = { cookie, origin: base, "content-type": "application/json" };
const post = (id, body) => fetch(`${base}/api/platforms/${id}`, { method: "POST", headers: H, body: JSON.stringify(body) }).then((r) => r.json().catch(() => ({})));
const status = (id) => fetch(`${base}/api/platforms/${id}/status`, { headers: H }).then((r) => r.json());

let pass = 0, fail = 0;
const t = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${n} ${d}`); };

// 워커와 같은 방식으로 잠금을 잡아봐요 (잡히면 바로 놓음)
function probe() {
  const db = new Database(`${DATA}/browser-lock.db`, { timeout: 0 });
  try { db.exec("BEGIN EXCLUSIVE"); db.exec("ROLLBACK"); return true; } catch { return false; } finally { db.close(); }
}
// 이 데이터 폴더의 브라우저 프로세스 (감싼 스크립트의 sleep 단계 포함)
function procs() {
  const out = execSync("ps -eo pid=,stat=,args=").toString().split("\n");
  const chrome = [], wrappers = [];
  for (const l of out) {
    const m = l.trim().match(/^(\d+)\s+(\S+)\s+(.*)$/);
    if (!m) continue;
    if (m[3].includes(`--user-data-dir=${DATA}/browser`)) chrome.push({ pid: Number(m[1]), main: !m[3].includes("--type=") });
    else if (m[3].includes(WRAP)) wrappers.push(Number(m[1]));
  }
  return { mains: chrome.filter((c) => c.main).length, all: chrome.map((c) => c.pid), wrappers: wrappers.length };
}
// 샘플링: 잠금이 잡히는(=워커가 가져갈 수 있는) 순간 브라우저나 실행 중인 감싼 스크립트가 남아 있으면 위반
function watch() {
  const w = { samples: 0, freeWithBrowser: 0, maxMains: 0, firstFreeAt: null, t0: Date.now(), stop: false, detail: "" };
  w.done = (async () => {
    while (!w.stop) {
      const p = procs();
      w.maxMains = Math.max(w.maxMains, p.mains);
      if (probe()) {
        w.firstFreeAt ??= Date.now() - w.t0;
        const after = procs(); // 잡은 직후 다시 확인
        if (p.mains + p.wrappers > 0 || after.mains + after.wrappers > 0) { w.freeWithBrowser++; w.detail = `브라우저 ${p.mains}/${after.mains}, 실행중 ${p.wrappers}/${after.wrappers}`; }
      }
      w.samples++;
      await sleep(200);
    }
  })();
  return w;
}
async function waitPhase(id, want, ms) { const t0 = Date.now(); let st; while (Date.now() - t0 < ms) { st = await status(id); if (st.open && want.includes(st.phase)) return st; await sleep(300); } return st; }
async function settle(ms = 20000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (probe() && procs().mains === 0 && procs().wrappers === 0) return Date.now() - t0; await sleep(300); } return null; }

// A) 브라우저가 켜지는 중(감싼 스크립트가 아직 sleep)에 닫기
{
  await post("naver", { action: "login" });
  await sleep(1000);
  const w = watch();
  const tClose = Date.now();
  const closing = post("naver", { action: "close" });
  await closing;
  const closeMs = Date.now() - tClose;
  const left = await settle();
  w.stop = true; await w.done;
  t("A 켜는 중 닫기: 정리 끝나기 전엔 잠금을 아무도 못 잡음", w.freeWithBrowser === 0, `샘플 ${w.samples}회, 위반 ${w.freeWithBrowser} ${w.detail}`);
  t("A 닫기 요청은 실행이 끝나고 정리될 때까지 기다림", closeMs >= (SLOW - 1.5) * 1000, `${closeMs}ms (실행 지연 ${SLOW}초)`);
  t("A 정리 후 잠금 해제·브라우저 0개", left !== null, `${left}ms`);
}

// B) 종료 지연: 준비된 브라우저를 멈춘 뒤(SIGSTOP) 닫기 → 닫기 실패 시간(10초) 동안 잠금 유지, 강제 종료 확인 후 해제
{
  await post("naver", { action: "login" });
  const st = await waitPhase("naver", ["ready", "loaded", "noInput"], 60000);
  const pids = procs().all;
  for (const p of pids) try { process.kill(p, "SIGSTOP"); } catch {}
  const w = watch();
  const tClose = Date.now();
  await post("naver", { action: "close" });
  const closeMs = Date.now() - tClose;
  const left = await settle();
  await sleep(800); // 해제 뒤 샘플이 한두 번 더 찍히게
  w.stop = true; await w.done;
  t("B 준비됨 상태 확인", ["ready", "loaded", "noInput"].includes(st?.phase), st?.phase);
  t("B 멈춘 브라우저 닫기: 강제 종료 확인 전엔 잠금 유지", w.freeWithBrowser === 0 && w.firstFreeAt !== null && w.firstFreeAt >= 9000, `첫 해제 ${w.firstFreeAt}ms, 위반 ${w.freeWithBrowser} ${w.detail}`);
  t("B 정리 후 브라우저 0개", left !== null, `닫기 ${closeMs}ms, 이후 ${left}ms`);
}

// C) 실패 직후 재시도: 브라우저를 멈춰 화면 응답 없음(30초) → 실패 → 곧바로 다시 열기
//    이전 브라우저 강제 종료가 끝나기 전에는 새 브라우저가 뜨면 안 돼요 (동시에 2개 금지)
{
  await post("naver", { action: "login" });
  await waitPhase("naver", ["ready", "loaded", "noInput"], 60000);
  for (const p of procs().all) try { process.kill(p, "SIGSTOP"); } catch {}
  const w = watch();
  let st;
  for (let i = 0; i < 6; i++) { await fetch(`${base}/api/platforms/naver/screen`, { headers: H, signal: AbortSignal.timeout(15000) }).catch(() => {}); st = await status("naver"); if (st.phase === "error") break; }
  const r = await post("naver", { action: "login" }); // 다시 시도
  const st2 = await waitPhase("naver", ["ready", "loaded", "noInput"], 90000);
  w.stop = true; await w.done;
  t("C 화면 멈춤 → 실패 표시", st?.phase === "error", st?.message);
  t("C 실패 직후 재시도: 브라우저 동시에 최대 1개", w.maxMains <= 1, `최대 ${w.maxMains}개`);
  t("C 그동안 다른 프로세스가 잠금을 못 잡음", w.freeWithBrowser === 0, `위반 ${w.freeWithBrowser} ${w.detail}`);
  t("C 재시도 세션은 이전 정리 후 정상으로 열림", ["ready", "loaded", "noInput"].includes(st2?.phase) && st2?.no === r.no, `${st2?.phase}`);
}

// D) 플랫폼 전환: 네이버가 켜지는 중에 배민 열기 → 네이버 실행·정리 후에 배민 실행
{
  await post("naver", { action: "close" });
  await settle();
  await post("naver", { action: "login" });
  await sleep(1000);
  const w = watch();
  await post("baemin", { action: "login" });
  const st = await waitPhase("baemin", ["ready", "loaded", "noInput", "error", "blocked"], 90000);
  w.stop = true; await w.done;
  t("D 전환 중 브라우저 동시에 최대 1개", w.maxMains <= 1, `최대 ${w.maxMains}개`);
  t("D 전환 중 다른 프로세스가 잠금을 못 잡음", w.freeWithBrowser === 0, `위반 ${w.freeWithBrowser} ${w.detail}`);
  t("D 배민 창이 열림", !!st?.phase, `${st?.phase} ${st?.message ?? ""}`);
  await post("baemin", { action: "close" });
  t("D 닫은 뒤 정리", (await settle()) !== null);
}

try { process.kill(-srv.pid, "SIGTERM"); } catch {}
await sleep(1500);
console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
