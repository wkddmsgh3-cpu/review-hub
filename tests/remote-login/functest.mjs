// usage: node functest.mjs <port>   (server must already be running from the new build, DATA_DIR=$S/fdata)
import fs from "node:fs";
import { execSync } from "node:child_process";
const port = process.argv[2];
const base = `http://localhost:${port}`;
const S = (process.env.TEST_DIR || "/tmp/review-hub-test");
fs.mkdirSync(`${S}/frames`, { recursive: true });
const DATA = `${S}/fdata`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, pass, detail = "") => { results.push({ name, pass, detail }); console.log(`${pass ? "PASS" : "FAIL"} ${name} ${detail}`); };
let cookie = "";
const H = (extra = {}) => ({ cookie, origin: base, "content-type": "application/json", ...extra });
const post = async (body, headers = H(), id = "naver") => { const r = await fetch(`${base}/api/platforms/${id}`, { method: "POST", headers, body: JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => ({})) }; };
const status = async (id = "naver") => (await fetch(`${base}/api/platforms/${id}/status`, { headers: H() })).json();
const chromeProcs = () => { try { return execSync(`pgrep -f -- "--user-data-dir=${DATA}/browser" | wc -l`).toString().trim(); } catch { return "0"; } };
const browserMains = () => { try { return Number(execSync(`ps -eo args | grep -- "--user-data-dir=${DATA}/browser" | grep -v grep | grep -vc -- "--type=" || true`).toString().trim()); } catch { return 0; } };
const lockFree = () => execSync(`DATA_DIR=${DATA} npx tsx tests/remote-login/lockprobe.mts`).toString().trim() === "FREE";
async function waitPhase(want, ms, id = "naver") { const t0 = Date.now(); let st; while (Date.now() - t0 < ms) { st = await status(id); if (st.open && want.includes(st.phase)) return { st, ms: Date.now() - t0 }; await sleep(500); } return { st, ms: null }; }

const r0 = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "testpw" }) });
cookie = (r0.headers.get("set-cookie") || "").split(";")[0];

// --- 인증·출처 ---
{
  const a = await fetch(`${base}/api/platforms/naver/screen`); check("미인증 화면 요청 거부", a.status === 401, `HTTP ${a.status}`);
  const b = await fetch(`${base}/api/platforms/naver/status`); check("미인증 상태 요청 거부", b.status === 401, `HTTP ${b.status}`);
  const c = await fetch(`${base}/api/platforms/naver`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"action":"login"}' }); check("미인증 조작 요청 거부", c.status === 401, `HTTP ${c.status}`);
  const d = await post({ action: "login" }, H({ origin: "https://evil.example" })); check("다른 사이트 출처의 변경 요청 거부", d.status === 403, `HTTP ${d.status}`);
  const e = await post({ action: "login" }, { cookie, "content-type": "application/json" }); check("출처 헤더 없는 변경 요청 거부", e.status === 403, `HTTP ${e.status}`);
  const f = await fetch(`${base}/api/platforms`, { headers: {} }); check("미인증 목록 요청 거부", f.status === 401, `HTTP ${f.status}`);
}

// --- 연타: 브라우저 하나 ---
{
  const rs = await Promise.all(Array.from({ length: 6 }, () => post({ action: "login" })));
  const nos = new Set(rs.map((r) => r.json.no));
  const w = await waitPhase(["ready", "loggedIn", "noInput", "blocked", "error"], 60000);
  await sleep(1500);
  check("로그인 6회 연타 → 세션 1개", nos.size === 1, `세션번호 ${[...nos]}`);
  check("로그인 6회 연타 → 브라우저 프로세스 1개", browserMains() === 1, `브라우저 메인 프로세스 ${browserMains()}개`);
  check("네이버 로그인 화면 도달(ready)", w.st?.phase === "ready", `phase=${w.st?.phase} 첫화면=${w.st?.firstFrameMs}ms ready=${w.st?.readyMs}ms`);
  // 동시 캡처 요청 10개 → 모두 이미지
  const shots = await Promise.all(Array.from({ length: 10 }, () => fetch(`${base}/api/platforms/naver/screen`, { headers: H() }).then((r) => r.status)));
  check("동시 화면 요청 10개 모두 응답(캡처 1개를 나눠 받음)", shots.every((s) => s === 200), shots.join(","));
}

// --- 허용되지 않은 주소 ---
{
  for (const u of ["http://127.0.0.1:3000", "https://169.254.169.254/latest", "https://localhost/", "https://10.0.0.1/", "https://example.com", "http://nid.naver.com", "https://naver.com.evil.example", "file:///etc/passwd", "https://user:pw@nid.naver.com/"]) {
    const r = await post({ action: "input", input: { kind: "goto", text: u } });
    check(`이동 차단: ${u}`, r.status === 400, `${r.status} ${r.json.error}`);
  }
  const ok = await post({ action: "input", input: { kind: "goto", text: "https://nid.naver.com/nidlogin.login?mode=form" } });
  check("허용 주소 이동(nid.naver.com)", ok.status === 200, `${ok.status} ${ok.json.error ?? ""}`);
  // 페이지 안에서 스크립트로 내부망/허용 밖으로 이동 시도 → 브라우저 단에서 차단
  // (화면 클릭 대신 키 입력이 아닌 경로라 직접 테스트하지 않음: 라우트 정책은 단위 테스트로 확인)
}

// --- 가짜 인증값 입력 → 어디에도 남지 않음 ---
const FAKE_ID = "fakeid_zq81";
const FAKE_PW = "FAKE-PW-7731-xq";
{
  await waitPhase(["ready"], 20000);
  // 아이디 칸, 비밀번호 칸 위치는 화면 비율로 (네이버 모바일 로그인)
  await post({ action: "input", input: { kind: "click", x: 0.5, y: 0.17 } });
  await post({ action: "input", input: { kind: "type", text: FAKE_ID } });
  await post({ action: "input", input: { kind: "click", x: 0.5, y: 0.26 } });
  await post({ action: "input", input: { kind: "type", text: FAKE_PW } });
  const shot = await fetch(`${base}/api/platforms/naver/screen`, { headers: H() });
  fs.writeFileSync(`${S}/frames/func-typed.jpg`, Buffer.from(await shot.arrayBuffer()));
  await post({ action: "input", input: { kind: "key", key: "Enter" } });
  await sleep(6000);
  const st = await status();
  fs.writeFileSync(`${S}/frames/func-after-enter.jpg`, Buffer.from(await (await fetch(`${base}/api/platforms/naver/screen`, { headers: H() })).arrayBuffer()));
  check("가짜 로그인 시도 후 네이버 공식 로그인 도메인 유지", (st.url || "").startsWith("https://nid.naver.com"), `현재 ${st.url}`);
  const bad = await post({ action: "input", input: { kind: "key", key: "Control+A" } });
  check("허용되지 않은 키 조합 거부", bad.status === 400, `${bad.status}`);
}

// --- save-url: 허용 도메인 + 민감 파라미터 제거 ---
{
  await post({ action: "input", input: { kind: "goto", text: "https://new.smartplace.naver.com/?token=SECRET123&shopId=42" } });
  await sleep(4000);
  const r = await post({ action: "save-url" });
  check("리뷰 페이지 저장은 허용 도메인 + 토큰 파라미터 제거", r.status !== 200 || !/SECRET123/.test(r.json.url || ""), `${r.status} ${r.json.url ?? r.json.error}`);
  const list = await (await fetch(`${base}/api/platforms`, { headers: H() })).json();
  check("목록 응답에 주소 쿼리 노출 없음", !JSON.stringify(list).includes("SECRET123"), "");
}

// --- 스크롤 한 번만, 손가락 위치 기준 ---
{
  await post({ action: "input", input: { kind: "goto", text: "https://new-m.smartplace.naver.com/" } });
  await sleep(5000);
  const a = Buffer.from(await (await fetch(`${base}/api/platforms/naver/screen`, { headers: H() })).arrayBuffer());
  const t0 = Date.now();
  const r = await post({ action: "input", input: { kind: "scroll", x: 0.5, y: 0.6, dy: 600 } });
  const inputMs = Date.now() - t0;
  await sleep(800);
  const b = Buffer.from(await (await fetch(`${base}/api/platforms/naver/screen`, { headers: H() })).arrayBuffer());
  fs.writeFileSync(`${S}/frames/func-scroll-a.jpg`, a); fs.writeFileSync(`${S}/frames/func-scroll-b.jpg`, b);
  check("스크롤 동작(화면이 바뀜)", r.status === 200 && !a.equals(b), `입력 응답 ${inputMs}ms`);
}

// --- 수집 동시 실행: 로그인 중이면 BUSY, 닫으면 진행 ---
{
  const out = execSync(`DATA_DIR=${DATA} REMOTE_BROWSER=1 BROWSER_PATH=$(find /opt/pw-browsers -path \'*chromium-*\' -name chrome -type f | head -1) npx tsx -e 'import("./src/lib/platforms/sync.ts").then(async m=>{try{await m.syncPlatform("naver");console.log("RESULT ok")}catch(e){console.log("RESULT",e.code||"",e.message)}})' 2>&1 | grep RESULT || true`).toString().trim();
  check("로그인 창 열린 동안 자동 수집 → 대기(BUSY)", /BUSY/.test(out), out);
  check("그동안에도 브라우저 1개", browserMains() === 1, `${browserMains()}개`);
  await post({ action: "close" });
  await sleep(1500);
  check("창 닫으면 잠금 해제", lockFree(), "");
  const out2 = execSync(`DATA_DIR=${DATA} REMOTE_BROWSER=1 BROWSER_PATH=$(find /opt/pw-browsers -path \'*chromium-*\' -name chrome -type f | head -1) timeout 120 npx tsx -e 'import("./src/lib/platforms/sync.ts").then(async m=>{try{const r=await m.syncPlatform("naver");console.log("RESULT ok",JSON.stringify(r))}catch(e){console.log("RESULT",e.code||"",e.message)}})' 2>&1 | grep RESULT || true`).toString().trim();
  check("창 닫은 뒤 수집 실행됨(BUSY 아님)", !/BUSY/.test(out2) && /RESULT/.test(out2), out2);
  check("수집 후 잠금 해제", lockFree(), "");
}

// --- 켜는 중에 닫기: 브라우저·잠금이 남지 않아야 ---
for (const delay of [150, 1200]) {
  await post({ action: "login" });
  await sleep(delay);
  const st = await status();
  await post({ action: "close" });
  await sleep(4000);
  check(`켜는 중(${delay}ms, ${st.phase})에 닫기 → 브라우저 0개·잠금 해제`, browserMains() === 0 && lockFree(), `브라우저 ${browserMains()}개`);
}

// --- 상태·화면 자동 요청은 유휴 시간을 늘리지 않음 ---
{
  await post({ action: "login" });
  await waitPhase(["ready", "loaded"], 60000);
  const a = (await status()).idleLeftMs;
  for (let i = 0; i < 4; i++) { await status(); await fetch(`${base}/api/platforms/naver/screen`, { headers: H() }); await sleep(1000); }
  const b = (await status()).idleLeftMs;
  await post({ action: "input", input: { kind: "scroll", x: 0.5, y: 0.5, dy: 10 } });
  const c = (await status()).idleLeftMs;
  check("자동 요청은 유휴 남은 시간을 늘리지 않음, 조작은 늘림", b < a - 3000 && c > b + 3000, `${a}→${b}→(조작)→${c}ms`);
  await post({ action: "close" });
  await sleep(1500);
}

// --- 비정상 종료 복구: 브라우저 강제 종료 ---
{
  await post({ action: "login" });
  await waitPhase(["ready", "loggedIn", "noInput", "blocked", "error"], 60000);
  for (const l of execSync("ps -eo pid=,args=").toString().split("\n")) {
    const m = l.trim().match(/^(\d+)\s+(\S+)(.*)$/);
    if (m && m[2].startsWith("/opt/pw-browsers") && m[3].includes(`--user-data-dir=${DATA}/browser`) && !m[3].includes("--type=")) process.kill(Number(m[1]), "SIGKILL");
  }
  const w = await waitPhase(["error"], 15000);
  check("브라우저 강제 종료 → 실패 사유 표시", w.st?.phase === "error", `${w.st?.message} (${w.ms}ms)`);
  check("강제 종료 후 잠금 해제", lockFree(), "");
  await post({ action: "login" });
  const w2 = await waitPhase(["ready", "loggedIn", "noInput", "blocked", "error"], 60000);
  await sleep(1000);
  check("다시 시도 → 정상, 브라우저 누적 없음", w2.st?.phase === "ready" && browserMains() === 1, `phase=${w2.st?.phase} 브라우저 ${browserMains()}개`);
}

// --- 캡처 지연: 렌더러 일시정지 ---
{
  const pids = execSync("ps -eo pid=,args=").toString().split("\n").map((l) => l.trim().match(/^(\d+)\s+(\S+)(.*)$/)).filter((m) => m && m[2].startsWith("/opt/pw-browsers") && m[3].includes("--type=renderer")).map((m) => m[1]);
  pids.forEach((p) => { try { process.kill(Number(p), "SIGSTOP"); } catch {} });
  const t0 = Date.now();
  const codes = [];
  for (let i = 0; i < 4; i++) { const t = Date.now(); const r = await fetch(`${base}/api/platforms/naver/screen`, { headers: H(), signal: AbortSignal.timeout(20000) }).catch(() => null); codes.push(`${r?.status ?? "끊김"}/${Date.now() - t}ms`); }
  const st = await status();
  check("화면 멈춤 재현 → 시간 초과 후 실패 사유 표시", st.phase === "error" && /응답/.test(st.message), `${codes.join(",")} → ${st.phase}: ${st.message} (${Date.now() - t0}ms)`);
  const tc = Date.now();
  const cl = await post({ action: "close" });
  check("멈춘 화면에서 창 닫기 → 제한 시간 안에 종료", cl.status === 200 && Date.now() - tc < 15000, `${Date.now() - tc}ms`);
  check("멈춘 브라우저 강제 종료 후 잠금 해제", lockFree(), "");
  pids.forEach((p) => { try { process.kill(Number(p), "SIGCONT"); } catch {} });
  await sleep(1000);
  await post({ action: "login" });
  const w = await waitPhase(["ready", "loggedIn", "noInput", "blocked", "error"], 60000);
  await sleep(1000);
  check("멈춤 후 다시 시도 → 정상, 브라우저 1개", w.st?.phase === "ready" && browserMains() === 1, `phase=${w.st?.phase} 브라우저 ${browserMains()}개`);
}

// --- 접속 실패(서버 브라우저가 인터넷에 못 나가는 상황) 는 별도 서버 실행으로 확인 (functest-netfail) ---

await post({ action: "close" });
await sleep(1500);

// --- 기록 확인: 가짜 아이디·비밀번호가 어디에도 없어야 ---
{
  // 서버 출력 기록: SERVER_LOG(ci.sh 가 넘겨줌) 또는 기본 위치. 기록 파일이 없으면 검사가 빈 채로 통과하지 않게 실패로 쳐요
  const SERVER_LOG = process.env.SERVER_LOG || `${S}/srv-func.log`;
  const hasLog = fs.existsSync(SERVER_LOG) && fs.statSync(SERVER_LOG).size > 0;
  check("서버 출력 기록 파일 있음(아래 검사 대상)", hasLog, SERVER_LOG);
  const grep = (needle) => { try { return execSync(`grep -rlaF -- "${needle}" ${DATA} ${SERVER_LOG} 2>/dev/null | grep -v "/browser/" || true`).toString().trim(); } catch { return ""; } };
  const hit1 = grep(FAKE_PW), hit2 = grep(FAKE_ID);
  check("가짜 비밀번호가 로그·DB·파일에 없음 (브라우저 프로필 제외)", !hit1, hit1 || "없음");
  check("가짜 아이디가 로그·DB·파일에 없음 (브라우저 프로필 제외)", !hit2, hit2 || "없음");
  const prof = (() => { try { return execSync(`grep -rlaF -- "${FAKE_PW}" ${DATA}/browser 2>/dev/null || true`).toString().trim(); } catch { return ""; } })();
  check("가짜 비밀번호가 브라우저 프로필에도 없음(자동완성 저장 안 됨)", !prof, prof || "없음");
  check("captures 폴더 생성 안 됨(기본)", !fs.existsSync(`${DATA}/captures`), "");
}
fs.writeFileSync(`${S}/functest-result.json`, JSON.stringify(results, null, 1));
console.log(`\n${results.filter((r) => r.pass).length}/${results.length} passed`);
