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
const A = await listen((q, r) => {
  const go = (l: string) => { r.writeHead(302, { Location: l }); r.end(); };
  if (q.url === "/start") return go("https://new.smartplace.naver.com/hop2");
  if (q.url === "/hop2") return go("https://evil.example/stolen-by-redirect");
  if (q.url === "/popredir") return go("https://evil.example/stolen-by-popup-redirect");
  r.setHeader("content-type", "text/html");
  if (q.url === "/pop") return r.end(`<a id=a target=_blank href="https://evil.example/stolen-by-popup">a</a><a id=b target=_blank href="https://nid.naver.com/popredir">b</a><a id=c target=_blank href="https://new.smartplace.naver.com/popup-ok">c</a>`);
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
await browser.close();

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
