// 화면(폰 브라우저) 쪽 시간 제한: 서버 상태 응답이 없거나·늦거나·401 이거나·입력칸 없는 화면일 때
// 15초 안내 → 60초 안에 이유 + 다시 시도, 이전 요청 정리. 서버 응답은 가짜로 바꿔 끼워요.
// 사용: 서버(REMOTE_BROWSER=1 APP_PASSWORD=testpw)를 띄운 뒤 node tests/remote-login/uitest.mjs <포트>
import { chromium } from "playwright-core";
import { execSync } from "node:child_process";
const port = process.argv[2] || "3012";
const base = `http://localhost:${port}`;
const exe = execSync("find /opt/pw-browsers -path '*chromium-*' -name chrome -type f | head -1").toString().trim();
const browser = await chromium.launch({ executablePath: exe });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const t = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${n} ${d}`); };

async function scenario(name, statusHandler, { expectSlow = true, expectFail = /./, failWithinMs = 66000, expectAmber = null, screen = null, amberText = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 } });
  const page = await ctx.newPage();
  await page.goto(`${base}/login`);
  await page.fill("input[type=password]", "testpw");
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 15000 });
  // 목록: 네이버 창이 열린 것처럼
  await page.route("**/api/platforms", async (route) => {
    const r = await route.fetch();
    const j = await r.json();
    j.remote = true;
    for (const p of j.platforms) if (p.id === "naver") p.windowOpen = true;
    await route.fulfill({ json: j });
  });
  await page.route("**/api/platforms/naver/screen**", (route) => (screen ? screen(route) : route.fulfill({ status: 503, body: "" })));
  // 브라우저 입장에서 진행 중인 상태 요청 수 (끊기·완료되면 빠져요)
  let inflight = 0, maxInflight = 0, calls = 0, aborted = 0;
  const isStatus = (r) => r.url().endsWith("/api/platforms/naver/status");
  page.on("request", (r) => { if (isStatus(r)) { calls++; inflight++; maxInflight = Math.max(maxInflight, inflight); } });
  page.on("requestfailed", (r) => { if (isStatus(r)) { aborted++; inflight--; } });
  page.on("requestfinished", (r) => { if (isStatus(r)) inflight--; });
  await page.route("**/api/platforms/naver/status", async (route) => {
    try { await statusHandler(route); } catch { /* 페이지가 끊은 요청 */ }
  });
  const t0 = Date.now();
  await page.goto(`${base}/connections`);
  let slowAt = null, failAt = null, amberAt = null, failText = "";
  while (Date.now() - t0 < failWithinMs + 4000) {
    const txt = await page.textContent("body");
    if (slowAt === null && /오래 걸리고|응답이 \d+초째|응답하지 않아요|아직 오지 않아요/.test(txt)) slowAt = Date.now() - t0;
    const red = page.locator(".border-red-300");
    if (failAt === null && (await red.count())) { failAt = Date.now() - t0; failText = (await red.first().locator("p").first().textContent()) || ""; }
    const amber = page.locator(".border-amber-300");
    if (amberAt === null && (await amber.count()) && (!amberText || amberText.test((await amber.first().textContent()) || ""))) amberAt = Date.now() - t0;
    if (expectAmber ? amberAt !== null : failAt !== null) break;
    await sleep(500);
  }
  const retry = await page.getByRole("button", { name: "다시 시도" }).count();
  if (expectAmber) t(`${name}: 이유 안내 + 다시 시도`, amberAt !== null && retry > 0 && (typeof expectAmber !== "number" || (amberAt >= expectAmber && amberAt <= expectAmber + 5000)), `${amberAt}ms`);
  else {
    if (expectSlow) t(`${name}: 15초 무렵 지연 안내`, slowAt !== null && slowAt >= 13000 && slowAt <= 20000, `${slowAt}ms`);
    t(`${name}: ${Math.round(failWithinMs / 1000)}초 안에 이유 + 다시 시도`, failAt !== null && failAt <= failWithinMs && retry > 0 && expectFail.test(failText), `${failAt}ms "${failText}"`);
  }
  t(`${name}: 상태 요청이 겹치지 않음`, maxInflight <= 1, `동시 최대 ${maxInflight}, 총 ${calls}회, 끊은 요청 ${aborted}`);
  // 다른 화면으로 이동하면(컴포넌트 정리) 진행 중이던 상태 요청이 끊기고 더 이상 안 보내요
  await page.goto("about:blank");
  await sleep(300);
  const after = calls;
  await sleep(2500);
  t(`${name}: 화면을 떠나면 남은·새 요청 없음`, inflight <= 0 && calls === after, `남은 ${inflight}, 떠난 뒤 새 요청 ${calls - after}`);
  await ctx.close();
}

const st = (phase, extra = {}) => ({ open: true, no: 1, phase, message: "", elapsedMs: 0, firstFrameMs: null, readyMs: null, url: null, popup: false, idleLeftMs: 600000, ...extra });
await scenario("상태 무응답", () => new Promise(() => {}), { expectFail: /응답하지 않아요/, failWithinMs: 61000 });
await scenario("상태 8초 지연", async (route) => { await sleep(8000); await route.fulfill({ json: st("navigating") }); }, { expectFail: /응답하지 않아요|준비되지 않았어요/, failWithinMs: 61000 });
await scenario("앱 로그인 만료(401)", (route) => route.fulfill({ status: 401, json: { error: "unauthorized" } }), { expectSlow: false, expectFail: /앱 로그인이 풀렸어요/, failWithinMs: 5000 });
await scenario("입력칸 없는 화면(서버가 loaded 에 멈춤)", (route) => route.fulfill({ json: st("loaded", { message: "로그인 입력칸을 찾는 중이에요" }) }), { expectFail: /60초 안에/, failWithinMs: 61000 });
await scenario("서버가 60초에 noInput 알림", (route) => route.fulfill({ json: st("noInput", { message: "60초 안에 로그인 입력칸을 찾지 못했어요" }) }), { expectAmber: true });
await scenario("서버 실패(error)", (route) => route.fulfill({ json: st("error", { message: "서버가 nid.naver.com 에 접속하지 못했어요 (ERR_TUNNEL_CONNECTION_FAILED)" }) }), { expectSlow: false, expectFail: /접속하지 못했어요/, failWithinMs: 5000 });
// 서버는 ready 인데 휴대폰에 화면 이미지가 한 장도 안 옴 → 시간 제한 유지
await scenario("ready 인데 이미지 없음", (route) => route.fulfill({ json: st("ready") }), { expectFail: /화면 이미지가 오지 않아요/, failWithinMs: 61000 });
// 첫 화면 몇 장 뒤 이미지 전송만 멈춤(상태는 정상) → 15초 뒤 안내 + 다시 시도
const sharp = (await import("node:module")).createRequire(`${process.cwd()}/package.json`)("sharp");
const jpg = await sharp({ create: { width: 412, height: 839, channels: 3, background: "#ffffff" } }).jpeg().toBuffer();
let shots = 0;
await scenario("첫 화면 뒤 이미지 멈춤", (route) => route.fulfill({ json: st("ready") }), {
  screen: (route) => (shots++ < 3 ? route.fulfill({ status: 200, contentType: "image/jpeg", body: jpg }) : route.fulfill({ status: 503, body: "" })),
  expectAmber: 17000,
  amberText: /새로 오지 않아요/,
  failWithinMs: 30000,
});
await browser.close();
console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
