// 유휴 만료: 폰 화면이 켜져 있어 화면·상태 요청은 계속 오지만 사람 조작이 없으면 IDLE_MS 뒤 창이 닫히고,
// 잠금이 풀려 워커 수집이 다시 도는지. MODE=extend 면 IDLE_MS*0.6 시점에 한 번 터치해서 연장되는지 확인.
// 사용: TEST_DIR=... IDLE_MS=600000 MODE=none|extend PORT=3040 EGRESS_UPSTREAM=... node tests/remote-login/idletest.mjs
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(`${process.cwd()}/package.json`);
const Database = require("better-sqlite3");
const IDLE = Number(process.env.IDLE_MS || 600000), MODE = process.env.MODE || "none", PORT = process.env.PORT || "3040";
const S = process.env.TEST_DIR || "/tmp/review-hub-test";
const DATA = `${S}/idata-${MODE}`;
fs.rmSync(DATA, { recursive: true, force: true });
fs.mkdirSync(DATA, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BP = execSync("find /opt/pw-browsers -path '*chromium-*' -name chrome -type f | head -1").toString().trim();
const env = { ...process.env, DATA_DIR: DATA, REMOTE_BROWSER: "1", BROWSER_PATH: BP, APP_PASSWORD: "testpw", REMOTE_IDLE_MS: String(IDLE) };
const out = `${S}/idletest-${MODE}.log`;
fs.writeFileSync(out, "");
const t0 = Date.now();
const log = (m) => { const l = `[+${Math.round((Date.now() - t0) / 1000)}s] ${m}`; console.log(l); fs.appendFileSync(out, l + "\n"); };
const web = spawn("npx", ["next", "start", "-p", PORT], { env, stdio: "ignore", detached: true });
const base = `http://localhost:${PORT}`;
for (let i = 0; i < 80; i++) { try { if ((await fetch(`${base}/login`)).ok) break; } catch {} await sleep(500); }
const cookie = ((await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"password":"testpw"}' })).headers.get("set-cookie") || "").split(";")[0];
const H = { cookie, origin: base, "content-type": "application/json" };
await fetch(`${base}/api/platforms`, { headers: H }); // DB 준비
// 워커가 2분마다 수집하도록 + 리뷰 페이지 저장(로그인 안 된 상태라 '로그인 풀림' 오류로 끝나도 수집 시도 기록은 남아요)
const db = new Database(`${DATA}/app.db`);
const set = (k, v) => db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(k, v);
set("reviewSyncMinutes", "2");
set("reviewUrl_naver", "https://new.smartplace.naver.com/");
const syncAt = () => { const r = db.prepare("SELECT value FROM settings WHERE key='syncStatus_naver'").get(); return r ? JSON.parse(r.value).at : null; };
const worker = spawn("npx", ["tsx", "src/worker.ts"], { env, stdio: ["ignore", fs.openSync(`${S}/idle-worker-${MODE}.log`, "w"), fs.openSync(`${S}/idle-worker-${MODE}.log`, "a")], detached: true });
const probe = () => execSync(`DATA_DIR=${DATA} npx tsx tests/remote-login/lockprobe.mts`).toString().trim();
const mains = () => Number(execSync(`ps -eo args | grep -- "--user-data-dir=${DATA}/browser" | grep -v grep | grep -vc -- "--type=" || true`).toString().trim());
// 워커 첫 수집이 끝난 뒤 로그인 창 열기
for (let i = 0; i < 200 && probe() !== "FREE"; i++) await sleep(1000);
await fetch(`${base}/api/platforms/naver`, { method: "POST", headers: H, body: '{"action":"login"}' });
const tOpen = Date.now();
log(`로그인 창 열림 (유휴 기준 ${IDLE / 1000}초, 모드 ${MODE})`);
let touched = false, closedAt = null, busySeen = false, lastSync = syncAt();
const syncBeforeClose = [];
while (Date.now() - tOpen < IDLE * 2.2 + 120000) {
  // 폰 화면처럼: 상태 1초마다, 화면 1초마다
  const st = await (await fetch(`${base}/api/platforms/naver/status`, { headers: H })).json();
  await fetch(`${base}/api/platforms/naver/screen`, { headers: H }).catch(() => {});
  if (MODE === "extend" && !touched && Date.now() - tOpen > IDLE * 0.6) {
    await fetch(`${base}/api/platforms/naver`, { method: "POST", headers: H, body: '{"action":"input","input":{"kind":"scroll","x":0.5,"y":0.5,"dy":10}}' });
    touched = Date.now();
    log("사람 조작 1번(스크롤)");
  }
  if (!st.open && closedAt === null) {
    closedAt = Date.now();
    log(`창 닫힘: ${st.closed} (열고 ${Math.round((closedAt - tOpen) / 1000)}초, 마지막 조작 기준 ${Math.round((closedAt - (touched || tOpen)) / 1000)}초)`);
    await sleep(2000);
    log(`닫힌 뒤 브라우저 ${mains()}개, 잠금 ${probe()}`);
    lastSync = syncAt();
  }
  if (st.open && probe().startsWith("BUSY")) busySeen = true;
  if (closedAt !== null) {
    const now = syncAt();
    if (now !== lastSync) { log(`워커 수집 재개됨 (닫히고 ${Math.round((Date.now() - closedAt) / 1000)}초 뒤)`); break; }
  } else syncBeforeClose.push(syncAt());
  await sleep(1000);
}
const openSec = closedAt ? (closedAt - tOpen) / 1000 : null;
const expect = MODE === "extend" ? (touched - tOpen + IDLE) / 1000 : IDLE / 1000;
const ok = closedAt !== null && openSec >= expect && openSec <= expect + Math.min(15, IDLE / 10000) + 5;
const syncOk = new Set(syncBeforeClose).size <= 1;
log(`${ok ? "PASS" : "FAIL"} 자동 요청만 있을 때 ${expect}초 뒤 닫힘 기대 → 실제 ${openSec}초`);
log(`${syncOk ? "PASS" : "FAIL"} 로그인 창 열린 동안 수집 시도 기록 변화 없음`);
try { process.kill(-web.pid, "SIGTERM"); } catch {}
try { process.kill(-worker.pid, "SIGTERM"); } catch {}
await sleep(2000);
// 판정 하나라도 실패면 종료 코드 1 (자동 시험이 놓치지 않게)
process.exit(ok && syncOk ? 0 : 1);
