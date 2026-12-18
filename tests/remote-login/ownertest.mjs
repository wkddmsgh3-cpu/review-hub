// 잠금 소유자만 브라우저를 정리하는지 (GPT v4 재검수 1번).
// 실제 서버 + 별도 워커 프로세스(실제 Chromium 으로 리뷰 수집)를 띄우고, 워커가 수집하는 동안
// 로그인 창이 잠금을 기다리다가 ① 취소 ② 45초 대기 만료 ③ 플랫폼 전환 될 때
// 워커의 브라우저 프로세스가 그대로 살아 있고, 수집이 정상으로 끝나며, 잠금 미소유자의 전체 정리 호출이 0회인지 봐요.
// ④ 획득과 취소가 겹치는 순간(워커가 끝나자마자 여러 간격으로 닫기)에도 잠금·브라우저가 남지 않는지 봐요.
// 사용: TEST_DIR=... [APP_DIR=검사할 빌드 폴더] [EGRESS_UPSTREAM=...] node tests/remote-login/ownertest.mjs
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
const APP = process.env.APP_DIR || process.cwd();
const HERE = new URL(".", import.meta.url).pathname;
const require = createRequire(`${APP}/package.json`);
const Database = require("better-sqlite3");
const S = process.env.TEST_DIR || "/tmp/review-hub-test";
const DATA = `${S}/owdata`;
const PORT = process.env.PORT || "3066";
fs.rmSync(DATA, { recursive: true, force: true });
fs.mkdirSync(DATA, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REAL = execSync("find /opt/pw-browsers -path '*chromium-*' -name chrome -type f | head -1").toString().trim();
const env = { ...process.env, DATA_DIR: DATA, REMOTE_BROWSER: "1", BROWSER_PATH: REAL, APP_PASSWORD: "testpw", REVIEWHUB_TEST_FAULTS: "1" };
const log = fs.openSync(`${S}/srv-ow.log`, "w");
const srv = spawn("npx", ["next", "start", "-p", PORT], { cwd: APP, env, stdio: ["ignore", log, log], detached: true });
const base = `http://localhost:${PORT}`;
for (let i = 0; i < 80; i++) { try { if ((await fetch(`${base}/login`)).ok) break; } catch {} await sleep(500); }
const cookie = ((await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"password":"testpw"}' })).headers.get("set-cookie") || "").split(";")[0];
const H = { cookie, origin: base, "content-type": "application/json" };
const post = (id, body) => fetch(`${base}/api/platforms/${id}`, { method: "POST", headers: H, body: JSON.stringify(body) }).then((r) => r.json().catch(() => ({})));
const status = (id) => fetch(`${base}/api/platforms/${id}/status`, { headers: H }).then((r) => r.json());
await fetch(`${base}/api/platforms`, { headers: H }); // DB 초기화
{ const db = new Database(`${DATA}/app.db`, { timeout: 2000 }); db.prepare("INSERT INTO settings (key, value) VALUES ('reviewUrl_naver', 'https://new.smartplace.naver.com/') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(); db.close(); }

let pass = 0, fail = 0;
const t = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${n} ${d}`); };
function probe() {
  const db = new Database(`${DATA}/browser-lock.db`, { timeout: 0 });
  try { db.exec("BEGIN EXCLUSIVE"); db.exec("ROLLBACK"); return true; } catch { return false; } finally { db.close(); }
}
const chromeMains = () => execSync("ps -eo pid=,args=").toString().split("\n").map((l) => l.trim().match(/^(\d+)\s+(.*)$/)).filter((m) => m && m[2].includes(`--user-data-dir=${DATA}/browser`) && !m[2].includes("--type=")).map((m) => Number(m[1]));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const killCalls = () => { try { return fs.readFileSync(`${DATA}/test-killcalls`, "utf8").trim().split("\n").filter(Boolean).map((l) => Number(l.split(" ")[0])); } catch { return []; } };
const workerPids = new Set();

function startWorker(holdMs) {
  const w = { pid: 0, out: "" };
  const p = spawn("npx", ["tsx", `${HERE}syncworker.mts`, "naver"], { cwd: APP, env: { ...env, APP_DIR: APP, REVIEWHUB_TEST_SYNC_HOLD_MS: String(holdMs) }, stdio: ["ignore", "pipe", "pipe"] });
  p.stdout.on("data", (d) => { w.out += d; const m = /PID (\d+)/.exec(w.out); if (m) { w.pid = Number(m[1]); workerPids.add(w.pid); } });
  p.stderr.on("data", (d) => { w.out += d; });
  w.done = new Promise((r) => p.on("exit", () => { const m = /RESULT (.*)/.exec(w.out); r(m ? JSON.parse(m[1]) : { ok: false, error: w.out.slice(-200) }); }));
  return w;
}
async function waitWorkerBrowser(ms = 30000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const m = chromeMains(); if (m.length) return m[0]; await sleep(200); } return null; }
async function waitPhase(id, pred, ms) { const t0 = Date.now(); let st; while (Date.now() - t0 < ms) { st = await status(id); if (pred(st)) return st; await sleep(300); } return st; }
const nonOwnerCalls = (before) => killCalls().slice(before).filter((pid) => !workerPids.has(pid)).length;

async function scenario(tag, holdMs, act) {
  const w = startWorker(holdMs);
  const chrome = await waitWorkerBrowser();
  t(`${tag}: 워커 수집 브라우저 실행`, !!chrome, `pid ${chrome}`);
  const before = killCalls().length;
  const note = await act();
  await sleep(2000);
  const stillAlive = chrome && alive(chrome) && chromeMains().includes(chrome);
  t(`${tag}: 워커 브라우저 프로세스 유지`, stillAlive, `${note ?? ""}`);
  t(`${tag}: 잠금 미소유자의 전체 정리 호출 0회`, nonOwnerCalls(before) === 0, `${nonOwnerCalls(before)}회`);
  const r = await w.done;
  t(`${tag}: 워커 수집 정상 완료`, r.ok === true, r.ok ? `리뷰 ${r.found}개` : r.error);
  await sleep(500);
  t(`${tag}: 끝난 뒤 잠금 해제·브라우저 0개`, probe() && chromeMains().length === 0);
}

// ① 대기 취소
await scenario("① 로그인 대기 취소", 15000, async () => {
  await post("naver", { action: "login" });
  const st = await waitPhase("naver", (x) => x.open && x.phase === "queued" && /기다리는 중/.test(x.message), 10000);
  await sleep(1500);
  const t0 = Date.now();
  await post("naver", { action: "close" });
  return `대기 확인 ${st?.phase}, 닫기 ${Date.now() - t0}ms`;
});
// ② 45초 대기 만료
await scenario("② 45초 대기 만료", 55000, async () => {
  await post("naver", { action: "login" });
  const st = await waitPhase("naver", (x) => x.open && x.phase === "error", 52000);
  const ok = /다른 작업이 브라우저를 쓰고 있어요/.test(st?.message || "");
  t("② 45초 뒤 대기 만료 안내", ok, st?.message);
  await post("naver", { action: "close" });
  return st?.phase;
});
// ③ 플랫폼 전환 (네이버 대기 → 배민 대기 → 닫기)
await scenario("③ 플랫폼 전환", 15000, async () => {
  await post("naver", { action: "login" });
  await waitPhase("naver", (x) => x.open && x.phase === "queued", 10000);
  await post("baemin", { action: "login" });
  const sb = await waitPhase("baemin", (x) => x.open && x.phase === "queued", 10000);
  const sn = await status("naver");
  await sleep(1000);
  await post("baemin", { action: "close" });
  return `네이버 ${sn.open ? sn.phase : "닫힘"}, 배민 ${sb?.phase}`;
});
// ④ 획득·취소가 겹칠 때: 워커가 끝나 잠금이 풀리는 순간 전후로 닫기
{
  let bad = 0; const notes = [];
  for (const off of [0, 100, 250, 500, 1000, 2000]) {
    const w = startWorker(0);
    await waitWorkerBrowser();
    await post("naver", { action: "login" });
    await waitPhase("naver", (x) => x.open && x.phase === "queued", 10000);
    await w.done;
    await sleep(off);
    await post("naver", { action: "close" });
    let ok = false;
    for (let i = 0; i < 60; i++) { if (probe() && chromeMains().length === 0) { ok = true; break; } await sleep(250); }
    if (!ok) bad++;
    notes.push(`${off}ms:${ok ? "정리" : "남음"}`);
  }
  t("④ 획득과 취소가 겹쳐도 잠금·브라우저가 남지 않음 (6회)", bad === 0, notes.join(" "));
}

console.log(`${pass}/${pass + fail} passed`);
try { process.kill(-srv.pid, "SIGTERM"); } catch {}
process.exit(fail ? 1 : 0);
