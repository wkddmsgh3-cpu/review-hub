// 서버 브라우저가 인터넷에 못 나가는 상황 2가지: 즉시 거부 / 응답 없이 멈춤(블랙홀)
import { spawn, execSync } from "node:child_process";
import net from "node:net";
import fs from "node:fs";
const S = (process.env.TEST_DIR || "/tmp/review-hub-test");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hole = net.createServer((sock) => { sock.on("error", () => {}); /* 아무 응답도 안 함 */ }).listen(9099);
const BP = execSync("find /opt/pw-browsers -path '*chromium-*' -name chrome -type f | head -1").toString().trim();
const out = [];
let failed = 0;
for (const [name, proxy, port] of [["즉시 거부", "http://127.0.0.1:9", 3021], ["응답 없음(블랙홀)", "http://127.0.0.1:9099", 3022]]) {
  const DATA = `${S}/ndata-${port}`;
  fs.rmSync(DATA, { recursive: true, force: true });
  // 브라우저는 앱의 출구 프록시만 써요 → 그 프록시가 나가는 길(상위 프록시)을 죽은 주소/블랙홀로 바꿔 재현
  const env = { ...process.env, DATA_DIR: DATA, REMOTE_BROWSER: "1", BROWSER_PATH: BP, APP_PASSWORD: "testpw", EGRESS_UPSTREAM: proxy };
  const srv = spawn("npx", ["next", "start", "-p", String(port)], { cwd: process.cwd(), env, stdio: "ignore", detached: true });
  const base = `http://localhost:${port}`;
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/login`)).ok) break; } catch {} await sleep(500); }
  const r = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"password":"testpw"}' });
  const cookie = (r.headers.get("set-cookie") || "").split(";")[0];
  const H = { cookie, origin: base, "content-type": "application/json" };
  const t0 = Date.now();
  await fetch(`${base}/api/platforms/naver`, { method: "POST", headers: H, body: '{"action":"login"}' });
  let st, shown15 = null;
  while (Date.now() - t0 < 75000) {
    st = await (await fetch(`${base}/api/platforms/naver/status`, { headers: H })).json();
    if (st.phase === "error" || st.phase === "blocked") break;
    await sleep(1000);
  }
  const ms = Date.now() - t0;
  out.push({ name, phase: st.phase, message: st.message, ms });
  console.log(`${name}: ${st.phase} "${st.message}" ${ms}ms`);
  // 판정: 60초 안에 이유와 함께 실패로 표시돼야 해요
  const okFail = st.phase === "error" && /접속하지 못했어요/.test(st.message || "") && ms <= 60000;
  console.log(`${okFail ? "PASS" : "FAIL"} ${name}: 60초 안에 접속 실패 이유 표시`);
  if (!okFail) failed++;
  // 재시도해도 누적 안 됨
  await fetch(`${base}/api/platforms/naver`, { method: "POST", headers: H, body: '{"action":"login"}' });
  await sleep(3000);
  const mains = Number(execSync(`ps -eo args | grep -- "--user-data-dir=${DATA}/browser" | grep -v grep | grep -vc -- "--type=" || true`).toString().trim());
  console.log(`  재시도 직후 브라우저 메인 프로세스: ${mains}개`);
  console.log(`${mains <= 1 ? "PASS" : "FAIL"} ${name}: 재시도해도 브라우저 누적 없음 (${mains}개)`);
  if (mains > 1) failed++;
  out.at(-1).browsersAfterRetry = mains;
  await fetch(`${base}/api/platforms/naver`, { method: "POST", headers: H, body: '{"action":"close"}' });
  await sleep(1000);
  try { process.kill(-srv.pid, "SIGTERM"); } catch {}
  await sleep(1500);
}
hole.close();
fs.writeFileSync(`${S}/netfail-result.json`, JSON.stringify(out, null, 1));
console.log(failed ? `FAIL netfail ${failed}건 실패` : "netfail passed");
process.exit(failed ? 1 : 0);
