// 리다이렉트 중간 단계·팝업·자바스크립트 이동, 내부망 연결이 '보내기 전에' 막히는지 모의 환경에서 확인해요.
// 사용: TEST_DIR=... [EGRESS_UPSTREAM=http://상위프록시] npx tsx tests/remote-login/navtest.mts
import https from "node:https";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const DIR = `${process.env.TEST_DIR || "/tmp/review-hub-test"}/navtest`;
fs.mkdirSync(DIR, { recursive: true });
process.env.DATA_DIR = `${DIR}/data`;
if (!fs.existsSync(`${DIR}/cert.pem`))
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${DIR}/key.pem`, "-out", `${DIR}/cert.pem`, "-days", "2", "-subj", "/CN=test"], { stdio: "ignore" });
const tls = { key: fs.readFileSync(`${DIR}/key.pem`), cert: fs.readFileSync(`${DIR}/cert.pem`) };
const { installNavigationGuard } = await import("../../src/lib/platforms/browser.ts");
const { startEgress } = await import("../../src/lib/platforms/egress.ts");
const { chromium } = await import("playwright-core");
const exe = execFileSync("sh", ["-c", "find /opt/pw-browsers -path '*chromium-*' -name chrome -type f | head -1"]).toString().trim() || undefined;

let pass = 0, fail = 0;
const t = (n: string, ok: boolean, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${n} ${d}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const listen = (h: https.RequestListener) => new Promise<{ port: number; srv: https.Server }>((r) => { const srv = https.createServer(tls, h).listen(0, "127.0.0.1", () => r({ port: (srv.address() as { port: number }).port, srv })); });

// ── A. 주소 정책 (허용 주소 → 비허용 주소로 넘기는 경우들)
const evilHits: string[] = [];
const B = await listen((q, r) => { evilHits.push(q.url ?? ""); r.end("evil"); });
const aHits: string[] = [];
const A = await listen((q, r) => {
  aHits.push(`${q.method} ${q.url}`);
  const go307 = (l: string) => { r.writeHead(307, { Location: l }); r.end(); };
  if (q.url === "/postpop") return go307("https://evil.example/stolen-by-post-popup");
  if (q.url === "/login-post" && q.method === "POST") { r.writeHead(302, { Location: "https://new.smartplace.naver.com/after-login" }); return r.end(); }
  const go = (l: string) => { r.writeHead(302, { Location: l }); r.end(); };
  if (q.url === "/start") return go("https://new.smartplace.naver.com/hop2");
  if (q.url === "/hop2") return go("https://evil.example/stolen-by-redirect");
  if (q.url === "/popredir") return go("https://evil.example/stolen-by-popup-redirect");
  r.setHeader("content-type", "text/html");
  if (q.url === "/pop") return r.end(`<a id=a target=_blank href="https://evil.example/stolen-by-popup">a</a><a id=b target=_blank href="https://nid.naver.com/popredir">b</a><a id=c target=_blank href="https://new.smartplace.naver.com/popup-ok">c</a><form id=pp method=post target=_blank action="https://nid.naver.com/postpop"><input name=id value=x></form><form id=lp method=post action="https://nid.naver.com/login-post"><input name=id value=x></form>`);
  if (q.url === "/js") return r.end(`<script>setTimeout(()=>location.href="https://evil.example/stolen-by-js",50)</script>`);
  if (q.url === "/meta") return r.end(`<meta http-equiv="refresh" content="0;url=https://evil.example/stolen-by-meta">`);
  r.end("<h1>ok</h1>");
});
const rules = ["nid.naver.com", "new.smartplace.naver.com", "new-m.smartplace.naver.com"].map((h) => `MAP ${h}:443 127.0.0.1:${A.port}`).concat(`MAP evil.example:443 127.0.0.1:${B.port}`).join(",");
const browser = await chromium.launch({ executablePath: exe, args: [`--host-resolver-rules=${rules}`, "--no-proxy-server"] });
const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
await ctx.newPage();
const blocked: string[] = [];
await installNavigationGuard(ctx, "naver", (r) => blocked.push(r));
const page = ctx.pages()[0];
if (process.env.NAV_DEBUG) ctx.on("page", (p) => { const t0 = Date.now(); console.log("DBG page", p.url()); p.on("framenavigated", (f) => !f.parentFrame() && console.log("DBG nav", Date.now() - t0, f.url())); p.on("close", () => console.log("DBG close", Date.now() - t0)); });
const err = await page.goto("https://nid.naver.com/start").then(() => "", (e: Error) => e.message.split("\n")[0]);
t("허용→허용→비허용 리다이렉트: 마지막 단계 차단", err.includes("ERR_BLOCKED_BY_CLIENT") && !evilHits.includes("/stolen-by-redirect"), err);
await sleep(300);
await page.goto("https://nid.naver.com/js").catch(() => {});
await sleep(1500);
t("자바스크립트 이동 차단", !evilHits.includes("/stolen-by-js"));
await page.goto("https://nid.naver.com/meta").catch(() => {});
await sleep(1500);
t("meta refresh 이동 차단", !evilHits.includes("/stolen-by-meta"));
await page.goto("https://nid.naver.com/pop").catch(() => {});
await page.click("#a");
await sleep(1200);
await page.click("#b");
await sleep(1500);
t("팝업 첫 주소 차단", !evilHits.includes("/stolen-by-popup"));
const popupUrls = ctx.pages().map((x) => x.url());
const before = ctx.pages().length;
await page.click("#c");
await sleep(2000);
const okPages = ctx.pages().slice(before);
const okPopup = okPages.map((x) => x.url());
const okText = okPages.length ? await okPages[0].textContent("body").catch(() => "") : "";
t("허용 주소 팝업은 정상으로 열림(실제 내용)", okPopup.includes("https://new.smartplace.naver.com/popup-ok") && okText === "ok", `${okPopup.join(",")} 내용=${okText}`);
t("팝업 리다이렉트 단계 차단", !evilHits.includes("/stolen-by-popup-redirect"));
t("비허용 서버 접속 0회", evilHits.length === 0, JSON.stringify(evilHits));
console.log("열린 탭:", popupUrls.join(" | "));
t("차단 사유 기록", blocked.length >= 4, `${blocked.length}건`);
// POST 팝업: 본문을 다시 보낼 수 없어 보내기 전에 막음
const nBlocked = blocked.length;
await page.goto("https://nid.naver.com/pop").catch(() => {});
await page.evaluate(() => (document.getElementById("pp") as HTMLFormElement).submit());
await sleep(2000);
t("POST 팝업: 서버로 보내기 전에 막음", !aHits.includes("POST /postpop") && !evilHits.includes("/stolen-by-post-popup"), aHits.filter((h) => h.includes("postpop")).join(",") || "보낸 요청 없음");
t("POST 팝업: 막은 이유 기록", blocked.slice(nBlocked).some((r) => r.includes("POST")), blocked.slice(nBlocked).join(" / "));
// 같은 창 로그인(POST) → 허용 주소로 이동: 정상, 본문은 한 번만
await page.goto("https://nid.naver.com/pop").catch(() => {});
await Promise.all([page.waitForURL("**/after-login", { timeout: 10000 }).catch(() => {}), page.evaluate(() => (document.getElementById("lp") as HTMLFormElement).submit())]);
t("같은 창 로그인 POST → 허용 주소 이동 정상", page.url() === "https://new.smartplace.naver.com/after-login", page.url());
t("로그인 POST 는 한 번만 전송", aHits.filter((h) => h === "POST /login-post").length === 1, `${aHits.filter((h) => h === "POST /login-post").length}회`);
await browser.close();

// 검사 준비(CDP) 실패: 첫 탭이면 설치 자체가 실패, 팝업이면 창을 닫고 이동하지 않음
{
  const b3 = await chromium.launch({ executablePath: exe, args: [`--host-resolver-rules=${rules}`, "--no-proxy-server"] });
  const c3 = await b3.newContext({ ignoreHTTPSErrors: true });
  await c3.newPage();
  const why: string[] = [];
  const failAll = async () => { throw new Error("모의 실패"); };
  const e1 = await installNavigationGuard(c3, "naver", (r) => why.push(r), failAll).then(() => "설치됨", (e: Error) => e.message);
  t("첫 탭 검사 준비 실패 → 설치 실패로 알림", e1 !== "설치됨", e1);
  const p3 = c3.pages()[0];
  const before = evilHits.length + aHits.length;
  const r3 = await p3.goto("https://nid.naver.com/ok-unguarded").then(() => "이동됨", (e: Error) => e.message.split("\n")[0]);
  t("검사가 준비 안 된 탭의 이동은 보내기 전에 막음", r3.includes("ERR_BLOCKED_BY_CLIENT") && evilHits.length + aHits.length === before, r3);
  await b3.close();
  // 첫 탭은 성공, 팝업만 실패하게
  const b4 = await chromium.launch({ executablePath: exe, args: [`--host-resolver-rules=${rules}`, "--no-proxy-server"] });
  const c4 = await b4.newContext({ ignoreHTTPSErrors: true });
  const p4 = await c4.newPage();
  const why4: string[] = [];
  const { guardRedirectsForTest } = await import("../../src/lib/platforms/browser.ts");
  let n = 0;
  await installNavigationGuard(c4, "naver", (r) => why4.push(r), async (id, pg, bl) => { if (n++ > 0) throw new Error("모의 실패"); await guardRedirectsForTest(id, pg, bl); });
  await p4.goto("https://nid.naver.com/pop");
  const hitsBefore = aHits.length;
  await p4.click("#c");
  await sleep(2000);
  // 코드로 새 탭을 열 때: 준비 전 이동은 막고(리다이렉트 단계 검사를 보장할 수 없어서), 준비를 기다리면 정상 이동
  const { waitGuarded } = await import("../../src/lib/platforms/browser.ts");
  const fresh = await chromium.launch({ executablePath: exe, args: [`--host-resolver-rules=${rules}`, "--no-proxy-server"] });
  const cf = await fresh.newContext({ ignoreHTTPSErrors: true });
  await cf.newPage();
  const whyF: string[] = [];
  await installNavigationGuard(cf, "naver", (r) => whyF.push(r));
  const goR = (p: import("playwright-core").Page, u: string) => p.goto(u).then((r) => `${r?.status()}`, (e: Error) => e.message.split("\n")[0].replace(/ at .*/, ""));
  // 검사 준비가 끝나기 전(1초 지연)에 바로 이동하는 새 탭 → 보내기 전에 막아요
  const slowB = await chromium.launch({ executablePath: exe, args: [`--host-resolver-rules=${rules}`, "--no-proxy-server"] });
  const cs = await slowB.newContext({ ignoreHTTPSErrors: true });
  await cs.newPage();
  const { guardRedirectsForTest: gr } = await import("../../src/lib/platforms/browser.ts");
  await installNavigationGuard(cs, "naver", () => {}, async (id, pg, bl) => { if (cs.pages().length > 1) await sleep(1000); await gr(id, pg, bl); });
  let evilBefore = evilHits.length;
  const raw = await cs.newPage();
  const rawR = await goR(raw, "https://nid.naver.com/start");
  t("새 탭을 검사 준비 전에 바로 이동 → 보내기 전에 막음", rawR.includes("ERR_BLOCKED_BY_CLIENT") && evilHits.length === evilBefore, `${rawR} 공격 서버 도달 ${evilHits.length - evilBefore}회`);
  await slowB.close();
  const results: string[] = [];
  for (let i = 0; i < 5; i++) {
    const np = await cf.newPage();
    const ok = await waitGuarded(np);
    results.push(ok ? await goR(np, "https://new.smartplace.naver.com/after-login") : "준비 실패");
    await np.close();
  }
  t("새 탭 준비를 기다린 뒤 허용 주소 이동 → 정상 (5회)", results.every((r) => r === "200"), results.join(","));
  evilBefore = evilHits.length;
  const np3 = await cf.newPage();
  await waitGuarded(np3);
  const redirR = await goR(np3, "https://nid.naver.com/start");
  t("준비된 새 탭: 허용→허용→비허용 리다이렉트 보내기 전 차단", redirR.includes("ERR_BLOCKED_BY_CLIENT") && evilHits.length === evilBefore, `${redirR} 공격 서버 도달 ${evilHits.length - evilBefore}회`);
  const np2 = await cf.newPage();
  await waitGuarded(np2);
  const evilR = await goR(np2, "https://evil.example/x");
  t("준비된 새 탭: 비허용 주소 차단", evilR.includes("ERR_BLOCKED_BY_CLIENT"), evilR);
  await fresh.close();
  t("팝업 검사 준비 실패 → 팝업 닫고 이동 안 함", c4.pages().length === 1 && !aHits.slice(hitsBefore).some((h) => h.includes("popup-ok")), `열린 탭 ${c4.pages().length}, ${why4.join(" / ")}`);
  await b4.close();
}

// ── B. 출구 프록시: 내부망 연결은 접속 전에 거절
const innerHits: string[] = [];
const C = await listen((q, r) => { innerHits.push(q.url ?? ""); r.end("inner"); });
const eg = await startEgress();
const b2 = await chromium.launch({ executablePath: exe, proxy: { server: `http://127.0.0.1:${eg.port}`, bypass: "<-loopback>" }, args: ["--disable-quic"] });
const c2 = await b2.newContext({ ignoreHTTPSErrors: true });
const p2 = await c2.newPage();
const tryGo = (u: string) => p2.goto(u, { timeout: 15000 }).then((r) => `status ${r?.status()}`, (e: Error) => e.message.split("\n")[0].replace(/ at .*/, ""));
for (const u of [`https://127.0.0.1:${C.port}/direct`, "https://169.254.169.254/latest/meta-data/", "https://10.0.0.1/", "https://[::1]/", `https://localhost:${C.port}/name`, "http://example.com/"]) {
  const r = await tryGo(u);
  t(`프록시 거절 ${u}`, /ERR_TUNNEL_CONNECTION_FAILED|ERR_PROXY|ERR_CONNECTION|ERR_EMPTY|ERR_FAILED|ERR_HTTP_RESPONSE_CODE_FAILURE|status 403/.test(r), r);
}
let dnsName = "";
try { const ips = (await (await import("node:dns")).promises.lookup("localtest.me", { all: true })).map((a) => a.address); if (ips.includes("127.0.0.1")) dnsName = "localtest.me"; } catch { /* DNS 없음 */ }
if (dnsName) t("내부 IP로 풀리는 공개 이름 거절", /ERR_/.test(await tryGo(`https://${dnsName}/`)));
else console.log("SKIP 내부 IP로 풀리는 공개 이름(localtest.me) — 이 환경 DNS에서 안 풀림 (단위 테스트의 모의 DNS로 대신 확인)");
if (process.env.EGRESS_UPSTREAM) {
  await sleep(500);
  await p2.goto("about:blank").catch(() => {});
  const r = await tryGo("https://nid.naver.com/nidlogin.login?mode=form");
  t("허용된 외부 사이트는 프록시 통과", r === "status 200", r);
  const inner = await p2.evaluate(async (port) => {
    const out: string[] = [];
    for (const u of [`https://127.0.0.1:${port}/fetch`, "https://169.254.169.254/x"]) {
      try { await fetch(u, { mode: "no-cors" }); out.push("ok"); } catch { out.push("blocked"); }
    }
    await new Promise<void>((res) => { const ws = new WebSocket(`wss://127.0.0.1:${port}/ws`); ws.onerror = () => { out.push("ws-blocked"); res(); }; ws.onopen = () => { out.push("ws-open"); res(); }; setTimeout(res, 5000); });
    return out;
  }, C.port);
  t("페이지 안 fetch·웹소켓의 내부망 요청 차단", inner.every((x) => x.includes("blocked")), inner.join(","));
} else console.log("SKIP 외부 사이트 통과 — EGRESS_UPSTREAM 없음");
t("내부 서버 접속 0회", innerHits.length === 0, JSON.stringify(innerHits));
console.log("프록시 거절 기록:", eg.stats.lastDenied.slice(0, 8).join(" | "));
await b2.close();
A.srv.close(); B.srv.close(); C.srv.close();
console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
