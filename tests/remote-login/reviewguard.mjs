// 리뷰 화면의 '플랫폼에서 열기'(action open)도 연결 화면과 같은 원격 보호를 거치는지.
// 서버 모드 + 앱 비밀번호 없음: 열기 거부·브라우저 안 뜸(초안 저장은 그대로). 비밀번호 있음: 쿠키 없으면 거부, 있으면 열림.
// 사용: TEST_DIR=... [EGRESS_UPSTREAM=...] node tests/remote-login/reviewguard.mjs
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(`${process.cwd()}/package.json`);
const Database = require("better-sqlite3");
const S = process.env.TEST_DIR || "/tmp/review-hub-test";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BP = execSync("find /opt/pw-browsers -path '*chromium-*' -name chrome -type f | head -1").toString().trim();
let pass = 0, fail = 0;
const t = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${n} ${d}`); };
const browsers = (data) => Number(execSync(`ps -eo args | grep -- "--user-data-dir=${data}/browser" | grep -v grep | wc -l`).toString().trim());

async function server(name, port, extra) {
  const DATA = `${S}/${name}`;
  fs.rmSync(DATA, { recursive: true, force: true });
  fs.mkdirSync(DATA, { recursive: true });
  // 스키마 만들고 실제(샘플 아님) 리뷰 한 건 넣기
  execSync(`DATA_DIR=${DATA} npx tsx -e 'import("./src/lib/db.ts").then((m) => m.db())'`, { stdio: "ignore" });
  const db = new Database(`${DATA}/app.db`);
  db.prepare("INSERT INTO reviews (id, platform, ext_id, content, demo, fetched_at) VALUES ('naver:1','naver','1','맛있어요',0,'2026-12-18')").run();
  db.close();
  const env = { ...process.env, DATA_DIR: DATA, REMOTE_BROWSER: "1", BROWSER_PATH: BP, ...extra };
  if (!extra.APP_PASSWORD) delete env.APP_PASSWORD;
  const web = spawn("npx", ["next", "start", "-p", String(port)], { env, stdio: "ignore", detached: true });
  const base = `http://localhost:${port}`;
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${base}/login`)).status < 500) break; } catch {} await sleep(500); }
  return { DATA, base, stop: () => { try { process.kill(-web.pid, "SIGTERM"); } catch {} } };
}
const post = (base, body, cookie = "") =>
  fetch(`${base}/api/reviews/naver:1`, { method: "POST", headers: { origin: base, "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });

// 1) 서버 모드 + 비밀번호 없음
{
  const s = await server("rgdata-nopw", 3073, {});
  const r = await post(s.base, { action: "open" });
  const j = await r.json().catch(() => ({}));
  t("비밀번호 없는 서버: 열기 거부(403)", r.status === 403, `${r.status} ${j.error ?? ""}`);
  await sleep(3000);
  t("비밀번호 없는 서버: 브라우저 안 뜸", browsers(s.DATA) === 0, `${browsers(s.DATA)}개`);
  const d = await post(s.base, { action: "save-draft", text: "감사합니다" });
  t("초안 저장은 그대로 동작", d.status === 200, `${d.status}`);
  s.stop();
}
// 2) 서버 모드 + 비밀번호 있음
{
  const s = await server("rgdata-pw", 3074, { APP_PASSWORD: "testpw" });
  const r0 = await post(s.base, { action: "open" });
  t("쿠키 없으면 열기 거부", r0.status === 401 || r0.status === 403 || r0.status === 307, `${r0.status}`);
  const cookie = ((await fetch(`${s.base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"password":"testpw"}' })).headers.get("set-cookie") || "").split(";")[0];
  const r1 = await post(s.base, { action: "open" }, cookie);
  t("로그인 쿠키 있으면 열림", r1.status === 200, `${r1.status}`);
  let st = {};
  for (let i = 0; i < 30; i++) { st = await (await fetch(`${s.base}/api/platforms/naver/status`, { headers: { cookie } })).json(); if (st.open && st.phase !== "queued") break; await sleep(1000); }
  t("로그인 창 세션 시작됨", !!st.open, `phase=${st.phase}`);
  await fetch(`${s.base}/api/platforms/naver`, { method: "POST", headers: { cookie, origin: s.base, "content-type": "application/json" }, body: '{"action":"close"}' });
  await sleep(4000);
  s.stop();
}
await sleep(1500);
console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
