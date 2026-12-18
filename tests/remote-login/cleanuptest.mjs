// 브라우저 종료를 확인하지 못했을 때(결과 false·확인 중 예외) 잠금을 붙잡고, 확인된 뒤에만 한 번 푸는지.
// 실제 서버·실제 Chromium 을 쓰고, 종료 확인 결과만 시험용 고장 파일(data/test-faults)로 바꿔요
// (REVIEWHUB_TEST_FAULTS=1 인 이 시험 서버에서만 동작). 이 테스트 프로세스가 워커처럼 0.2초마다 잠금을 잡아봐요.
//  L1 로그인 창 닫기 + 확인 false → 수동 '종료 다시 확인'으로 복구
//  L2 로그인 창 닫기 + 확인 예외 → 자동 재확인으로 복구
//  S  리뷰 수집 마무리 + 확인 false → 자동 재확인으로 복구
//  I1 초기화 실패(이동 검사 설치 실패) + 확인 false → 자동 재확인으로 복구
//  I2 브라우저 실행 실패 + 확인 예외 → 자동 재확인으로 복구
//  P  실행 전 확인에서 남은 브라우저 → 새 브라우저를 띄우지 않음
// 사용: TEST_DIR=... [EGRESS_UPSTREAM=...] node tests/remote-login/cleanuptest.mjs
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(`${process.cwd()}/package.json`);
const Database = require("better-sqlite3");
const S = process.env.TEST_DIR || "/tmp/review-hub-test";
const DATA = `${S}/cldata`;
const PORT = process.env.PORT || "3065";
const RECHECK = 3000;
fs.rmSync(DATA, { recursive: true, force: true });
fs.mkdirSync(DATA, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REAL = execSync("find /opt/pw-browsers -path '*chromium-*' -name chrome -type f | head -1").toString().trim();
const env = { ...process.env, DATA_DIR: DATA, REMOTE_BROWSER: "1", BROWSER_PATH: REAL, APP_PASSWORD: "testpw", REVIEWHUB_TEST_FAULTS: "1", REMOTE_RECHECK_MS: String(RECHECK) };
const log = fs.openSync(`${S}/srv-cl.log`, "w");
const srv = spawn("npx", ["next", "start", "-p", PORT], { env, stdio: ["ignore", log, log], detached: true });
const base = `http://localhost:${PORT}`;
for (let i = 0; i < 80; i++) { try { if ((await fetch(`${base}/login`)).ok) break; } catch {} await sleep(500); }
const cookie = ((await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"password":"testpw"}' })).headers.get("set-cookie") || "").split(";")[0];
const H = { cookie, origin: base, "content-type": "application/json" };
const postRaw = (id, body) => fetch(`${base}/api/platforms/${id}`, { method: "POST", headers: H, body: JSON.stringify(body) }).then(async (r) => ({ code: r.status, body: await r.json().catch(() => ({})) }));
const post = (id, body) => postRaw(id, body).then((r) => r.body);
const status = (id) => fetch(`${base}/api/platforms/${id}/status`, { headers: H }).then((r) => r.json());
const list = () => fetch(`${base}/api/platforms`, { headers: H }).then((r) => r.json());

let pass = 0, fail = 0;
const t = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${n} ${d}`); };

const fault = (...w) => fs.writeFileSync(`${DATA}/test-faults`, w.join(" "));
function probe() {
  const db = new Database(`${DATA}/browser-lock.db`, { timeout: 0 });
  try { db.exec("BEGIN EXCLUSIVE"); db.exec("ROLLBACK"); return true; } catch { return false; } finally { db.close(); }
}
const mains = () => execSync("ps -eo args=").toString().split("\n").filter((l) => l.includes(`--user-data-dir=${DATA}/browser`) && !l.includes("--type=")).length;
function releases() {
  const db = new Database(`${DATA}/app.db`, { readonly: true, timeout: 2000 });
  try { return db.prepare("SELECT COUNT(*) c FROM logs WHERE message LIKE '브라우저 종료 확인 후 잠금 해제%'").get().c; } finally { db.close(); }
}
// 리뷰 수집이 돌 수 있게 리뷰 페이지 주소를 넣어둬요 (로그인 안 된 프로필이라 수집 자체는 '로그인 풀림'으로 끝나요)
{ await list(); const db = new Database(`${DATA}/app.db`, { timeout: 2000 }); db.prepare("INSERT INTO settings (key, value) VALUES ('reviewUrl_naver', 'https://new.smartplace.naver.com/') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(); db.close(); }

// 붙잡힌 동안: 다른 프로세스는 잠금을 못 잡고, 새 로그인·수집은 이유와 함께 바로 거절
async function whileStuck(tag, holdMs = 8000) {
  const t0 = Date.now(); let samples = 0, free = 0;
  while (Date.now() - t0 < holdMs) { samples++; if (probe()) free++; await sleep(200); }
  t(`${tag}: 확인 실패 중 다른 프로세스 잠금 획득 실패`, free === 0 && samples > 20, `${samples}회 중 획득 ${free}회 (${holdMs / 1000}초, 자동 재확인 ${Math.floor(holdMs / RECHECK)}회 포함)`);
  const l = await list();
  t(`${tag}: 화면에 원인 표시`, !!l.cleanup?.reason, l.cleanup ? `${l.cleanup.reason} · 재확인 ${l.cleanup.attempts}회` : "없음");
  const t1 = Date.now();
  await post("naver", { action: "login" });
  let st; for (let i = 0; i < 20; i++) { st = await status("naver"); if (st.open && st.phase === "error") break; await sleep(250); }
  t(`${tag}: 새 로그인은 기다리지 않고 이유와 함께 거절`, st?.phase === "error" && /확인하지 못해서/.test(st.message) && mains() === 0, `${Date.now() - t1}ms "${(st?.message || "").slice(0, 50)}…"`);
  await post("naver", { action: "close" });
  const s = await postRaw("naver", { action: "sync" });
  t(`${tag}: 수집도 거절(409)`, s.code === 409 && /확인하지 못해서/.test(s.body.error || ""), `${s.code}`);
}
// 복구: 고장을 없애면 확인된 뒤 한 번만 해제 → 수집 재개
async function recover(tag, how) {
  const before = releases();
  fault();
  const t0 = Date.now();
  if (how === "수동") {
    const r = await post("naver", { action: "recheck" });
    t(`${tag}: '종료 다시 확인' 응답`, r.ok && !r.cleanup, r.message);
  }
  let freeAt = null;
  while (Date.now() - t0 < RECHECK * 3) { if (probe()) { freeAt = Date.now() - t0; break; } await sleep(100); }
  await sleep(500);
  const l = await list();
  t(`${tag}: 확인 후 잠금 해제(${how})`, freeAt !== null && !l.cleanup, `${freeAt}ms`);
  t(`${tag}: 해제는 한 번`, releases() - before === 1, `${releases() - before}회`);
  const s = await postRaw("naver", { action: "sync" });
  t(`${tag}: 수집 재개(브라우저 실행까지 진행)`, s.code !== 409 && mains() === 0 && probe(), `${s.code} ${(s.body.error || `리뷰 ${s.body.found}개`).slice(0, 40)}`);
}

// L1
{
  fault();
  await post("naver", { action: "login" });
  let st; for (let i = 0; i < 120; i++) { st = await status("naver"); if (st.open && ["ready", "loaded", "noInput", "error"].includes(st.phase)) break; await sleep(500); }
  t("L1: 로그인 창 열림", ["ready", "loaded", "noInput"].includes(st?.phase), st?.phase);
  fault("check-false");
  await post("naver", { action: "close" });
  t("L1: 닫기 후 실제 브라우저는 0개(확인 결과만 실패)", mains() === 0, `${mains()}개`);
  await whileStuck("L1");
  // 고장이 남아 있으면 수동 재확인도 풀지 않음
  const r = await post("naver", { action: "recheck" });
  t("L1: 고장 중 수동 재확인은 풀지 않음", !!r.cleanup && !probe(), r.message);
  await recover("L1", "수동");
}
// L2
{
  await post("naver", { action: "login" });
  let st; for (let i = 0; i < 120; i++) { st = await status("naver"); if (st.open && ["ready", "loaded", "noInput", "error"].includes(st.phase)) break; await sleep(500); }
  fault("check-throw");
  await post("naver", { action: "close" });
  await whileStuck("L2");
  const l = await list();
  t("L2: 예외 원인 표시", /오류/.test(l.cleanup?.reason || ""), l.cleanup?.reason);
  await recover("L2", "자동");
}
// S
{
  fault("check-false");
  const s = await postRaw("naver", { action: "sync" });
  t("S: 수집은 끝났지만(오류 포함) 종료 확인 실패", s.code !== 409 && !probe(), `${s.code} ${(s.body.error || "").slice(0, 40)}`);
  await whileStuck("S");
  await recover("S", "자동");
}
// I1
{
  fault("guard-fail", "check-false");
  await post("naver", { action: "login" });
  let st; for (let i = 0; i < 60; i++) { st = await status("naver"); if (st.open && st.phase === "error") break; await sleep(500); }
  t("I1: 초기화 실패 표시", /이동 검사를 준비하지 못했어요/.test(st?.message || ""), (st?.message || "").slice(0, 60));
  await post("naver", { action: "close" });
  fault("check-false"); // guard-fail 은 거두고 확인 실패만 유지
  await whileStuck("I1");
  await recover("I1", "자동");
}
// I2
{
  fault("launch-fail", "check-throw");
  const s = await postRaw("naver", { action: "sync" });
  t("I2: 실행 실패 표시", /실행 실패/.test(s.body.error || ""), (s.body.error || "").slice(0, 50));
  t("I2: 실행 실패 뒤 확인 예외 → 잠금 유지", !probe());
  fault("check-throw");
  await whileStuck("I2");
  await recover("I2", "자동");
}
// P
{
  fault("precheck-false");
  await post("naver", { action: "login" });
  let st; for (let i = 0; i < 40; i++) { st = await status("naver"); if (st.open && st.phase === "error") break; await sleep(250); }
  t("P: 남은 브라우저가 있으면 새로 띄우지 않음", /이전 브라우저가 아직 남아/.test(st?.message || "") && mains() === 0, (st?.message || "").slice(0, 60));
  await post("naver", { action: "close" });
  fault();
}

console.log(`${pass}/${pass + fail} passed`);
try { process.kill(-srv.pid, "SIGTERM"); } catch {}
process.exit(fail ? 1 : 0);
