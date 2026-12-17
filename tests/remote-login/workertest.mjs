import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(`${process.cwd()}/package.json`);
const Database = require("better-sqlite3");
const S = (process.env.TEST_DIR || "/tmp/review-hub-test");
const DATA = `${S}/fdata`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BP = execSync("find /opt/pw-browsers -path '*chromium-*' -name chrome -type f | head -1").toString().trim();
const env = { ...process.env, DATA_DIR: DATA, REMOTE_BROWSER: "1", BROWSER_PATH: BP, APP_PASSWORD: "testpw" };
const db = new Database(`${DATA}/app.db`);
db.prepare("INSERT INTO settings(key,value) VALUES('reviewSyncMinutes','10') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run();
const syncAt = () => { const r = db.prepare("SELECT value FROM settings WHERE key='syncStatus_naver'").get(); return r ? JSON.parse(r.value).at : null; };
const web = spawn("npx", ["next", "start", "-p", "3030"], { cwd: process.cwd(), env, stdio: "ignore", detached: true });
const worker = spawn("npx", ["tsx", "src/worker.ts"], { cwd: process.cwd(), env, stdio: ["ignore", fs.openSync(`${S}/worker.log`, "w"), fs.openSync(`${S}/worker.log`, "a")], detached: true });
const base = "http://localhost:3030";
for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/login`)).ok) break; } catch {} await sleep(500); }
const cookie = ((await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"password":"testpw"}' })).headers.get("set-cookie") || "").split(";")[0];
const H = { cookie, origin: base, "content-type": "application/json" };
const log = (m) => { const line = `[${new Date().toISOString().slice(11, 19)}] ${m}`; console.log(line); fs.appendFileSync(`${S}/workertest.log`, line + "\n"); };
fs.writeFileSync(`${S}/workertest.log`, "");
await fetch(`${base}/api/platforms/naver`, { method: "POST", headers: H, body: '{"action":"login"}' });
const before = syncAt();
log(`로그인 창 열림. 마지막 수집 시각 ${before}`);
// 다음 10분 정각 + 40초까지 로그인 창 유지 (상태 요청으로 유휴 만료 방지)
const now = new Date(); const next = new Date(now); next.setSeconds(0, 0); next.setMinutes(Math.ceil((now.getMinutes() + 1) / 10) * 10); const until = +next + 40000;
log(`워커 예약 시각 ${next.toISOString().slice(11, 19)} 지나 40초까지 대기`);
// 상태 요청은 이제 유휴 시간을 늘리지 않아요 → 2분마다 작은 스크롤로 사람 조작을 흉내 내요
while (Date.now() < until) { await fetch(`${base}/api/platforms/naver`, { method: "POST", headers: H, body: '{"action":"input","input":{"kind":"scroll","x":0.5,"y":0.5,"dy":10}}' }); await sleep(120000 > until - Date.now() ? Math.max(1000, until - Date.now()) : 120000); }
const lock = JSON.parse(fs.readFileSync(`${DATA}/browser-lock.info`, "utf8") || "{}");
const mid = syncAt();
log(`예약 시각 지남: 잠금=${lock.purpose}, 수집 실행 여부=${mid !== before ? "실행됨(실패)" : "대기함(정상)"}`);
const tClose = Date.now();
await fetch(`${base}/api/platforms/naver`, { method: "POST", headers: H, body: '{"action":"close"}' });
log("로그인 창 닫음 → 워커 재시도 기다림 (최대 90초)");
let after = mid;
while (Date.now() - tClose < 90000) { await sleep(3000); after = syncAt(); if (after !== mid) break; }
log(`창 닫은 뒤 수집: ${after !== mid ? `재개됨 (${Math.round((Date.now() - tClose) / 1000)}초 후)` : "재개 안 됨"}`);
const ok = mid === before && after !== mid;
log(ok ? "PASS 워커: 로그인 중 대기 → 닫은 뒤 재개" : "FAIL 워커 테스트");
try { process.kill(-web.pid, "SIGTERM"); } catch {}
try { process.kill(-worker.pid, "SIGTERM"); } catch {}
await sleep(2000);
process.exit(0);
