// PC 설치(REMOTE_BROWSER 아님): 사람이 뜬 창을 직접 조작(실제 X 입력, xdotool)하면 유휴 만료가 미뤄지고,
// 조작을 멈추면 IDLE_MS 뒤 닫히는지. 조작 없음(MODE=none)은 IDLE_MS 뒤 닫히는지.
// 사용: xvfb-run -a env TEST_DIR=... IDLE_MS=40000 MODE=none|input PORT=3067 EGRESS_UPSTREAM=... node tests/remote-login/desktopidle.mjs
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
const IDLE = Number(process.env.IDLE_MS || 40000), MODE = process.env.MODE || "input", PORT = process.env.PORT || "3067";
const S = process.env.TEST_DIR || "/tmp/review-hub-test";
const DATA = `${S}/ddata-${MODE}`;
fs.rmSync(DATA, { recursive: true, force: true });
fs.mkdirSync(DATA, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BP = execSync("find /opt/pw-browsers -path '*chromium-*' -name chrome -type f | head -1").toString().trim();
const env = { ...process.env, DATA_DIR: DATA, BROWSER_PATH: BP, APP_PASSWORD: "testpw", REMOTE_IDLE_MS: String(IDLE) };
delete env.REMOTE_BROWSER;
const t0 = Date.now();
const log = (m) => console.log(`[+${Math.round((Date.now() - t0) / 1000)}s] ${m}`);
let pass = 0, fail = 0;
const t = (n, ok, d = "") => { ok ? pass++ : fail++; log(`${ok ? "PASS" : "FAIL"} ${n} ${d}`); };
const web = spawn("npx", ["next", "start", "-p", PORT], { env, stdio: "ignore", detached: true });
const base = `http://localhost:${PORT}`;
for (let i = 0; i < 80; i++) { try { if ((await fetch(`${base}/login`)).ok) break; } catch {} await sleep(500); }
const cookie = ((await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"password":"testpw"}' })).headers.get("set-cookie") || "").split(";")[0];
const H = { cookie, origin: base, "content-type": "application/json" };
await fetch(`${base}/api/platforms`, { headers: H });
const status = async () => (await fetch(`${base}/api/platforms/naver/status`, { headers: H })).json();
await fetch(`${base}/api/platforms/naver`, { method: "POST", headers: H, body: '{"action":"login"}' });
const tOpen = Date.now();
let st;
for (let i = 0; i < 90; i++) { st = await status(); if (["ready", "loggedIn", "noInput", "blocked", "error"].includes(st.phase)) break; await sleep(1000); }
log(`로그인 창 상태: ${st.phase} ${st.message ?? ""}`);
const win = () => execSync(`xdotool search --onlyvisible --class chromium | tail -1`).toString().trim();
// 실제 X 입력: 창 안을 클릭하고 스크롤 (리뷰허브 input API 를 거치지 않아요)
const touch = () => {
  const w = win();
  // 창 관리자가 없는 가상 화면이라 활성화 없이 화면 좌표로 실제 마우스 입력을 보내요
  execSync(`xdotool mousemove --window ${w} 400 500 click 1 click 5`, { stdio: "ignore" });
};
let lastTouch = tOpen, closedAt = null;
const touchUntil = MODE === "input" ? tOpen + IDLE * 1.75 : tOpen;
while (Date.now() - tOpen < IDLE * 4) {
  if (Date.now() < touchUntil && Date.now() - lastTouch > IDLE / 4) {
    try { touch(); lastTouch = Date.now(); log("창 직접 조작(클릭·스크롤)"); } catch (e) { log(`조작 실패 ${e.message}`); }
  }
  st = await status();
  if (!st.open) { closedAt = Date.now(); log(`창 닫힘: ${st.closed ?? ""}`); break; }
  await sleep(1000);
}
const openSec = closedAt ? (closedAt - tOpen) / 1000 : null;
const fromLast = closedAt ? (closedAt - lastTouch) / 1000 : null;
const slack = Math.min(15, IDLE / 10000) + 5;
if (MODE === "input") {
  t("직접 조작 중에는 닫히지 않음", openSec !== null && openSec > IDLE * 1.75 / 1000, `열린 시간 ${openSec}초 (유휴 기준 ${IDLE / 1000}초)`);
  t("조작을 멈추면 유휴 시간 뒤 닫힘", fromLast !== null && fromLast >= IDLE / 1000 - IDLE / 10000 && fromLast <= IDLE / 1000 + slack, `마지막 조작 뒤 ${fromLast}초`);
} else {
  t("조작 없으면 유휴 시간 뒤 닫힘", openSec !== null && openSec >= IDLE / 1000 && openSec <= IDLE / 1000 + slack, `열린 시간 ${openSec}초`);
}
await sleep(2000);
const left = Number(execSync(`ps -eo args | grep -- "--user-data-dir=${DATA}/browser" | grep -v grep | wc -l`).toString().trim());
t("닫힌 뒤 브라우저 프로세스 0개", left === 0, `${left}개`);
try { process.kill(-web.pid, "SIGTERM"); } catch {}
await sleep(1500);
console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
