// 가상 화면(Xvfb) 위 "화면 있는 브라우저" 시험. 인터넷 없이 가짜 페이지만 써요.
// 실행: TEST_DIR=/tmp/rh-headful BROWSER_PATH=... npx tsx tests/remote-login/headful.mts
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const S = process.env.TEST_DIR || "/tmp/review-hub-headful";
process.env.DATA_DIR = `${S}/hdata`;
process.env.REMOTE_BROWSER = "1";
fs.mkdirSync(process.env.DATA_DIR, { recursive: true });
let pass = 0, fail = 0;
const t = (name: string, ok: boolean, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${d}`); };
const D = await import("../../src/lib/platforms/display.ts");
const B = await import("../../src/lib/platforms/browser.ts");
const xvfbCount = () => execFileSync("ps", ["-eo", "stat=,comm="]).toString().split("\n").filter((l) => /Xvfb/.test(l) && !/^Z/.test(l.trim())).length;
const before = xvfbCount();
const d1 = await D.ensureDisplay();
const d2 = await D.ensureDisplay();
t("가상 화면 켜짐", !!d1 && d1 === d2, String(d1));
t("가상 화면은 하나만", xvfbCount() - before <= 1, `${xvfbCount() - before}`);
const chromeArgs = () => execFileSync("ps", ["-eo", "args="]).toString().split("\n").filter((l) => l.includes(`${process.env.DATA_DIR}/browser/`) && !l.includes("--type="));

async function check(id: "coupangeats" | "baemin", wantHeadful: boolean) {
  const ctx = await B.launchContext(id, { headless: true });
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    // 실제 접속 없이 허용 주소의 가짜 https 페이지를 띄워요 (userAgentData 는 https 에서만 보여요)
    const host = id === "coupangeats" ? "store.coupangeats.com" : "self.baemin.com";
    await ctx.route(`https://${host}/__rh_headful_test`, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<p>test</p>" }));
    await page.goto(`https://${host}/__rh_headful_test`);
    const ua = await page.evaluate(() => navigator.userAgent);
    const uad = await page.evaluate(async () => (navigator as unknown as { userAgentData?: { getHighEntropyValues(h: string[]): Promise<Record<string, unknown>> } }).userAgentData?.getHighEntropyValues(["platform", "mobile"]));
    const main = chromeArgs().find((l) => l.includes(`/browser/${id}`)) ?? "";
    const headless = /--headless/.test(main);
    t(`${id}: ${wantHeadful ? "화면 있는" : "화면 없는"} 브라우저`, headless === !wantHeadful, headless ? "headless" : "headful");
    const major = Number((await ctx.browser()?.version())?.split(".")[0] ?? ua.match(/Chrome\/(\d+)/)?.[1]);
    if (wantHeadful) t(`${id}: UA 버전 = 실제 버전`, ua.includes(`Chrome/${D.browserMajorVersion(process.env.BROWSER_PATH || (await import("playwright-core")).chromium.executablePath())}.0.0.0`), ua);
    else t(`${id}: 기존 UA 그대로`, ua === B.MOBILE.userAgent, ua);
    t(`${id}: 모바일·안드로이드 정보`, uad?.mobile === true && uad?.platform === "Android", JSON.stringify(uad));
    const shot = await page.screenshot({ type: "jpeg", quality: 50 });
    t(`${id}: 화면 캡처`, shot.length > 500, `${shot.length}B ${major || ""}`);
  } finally {
    await B.closeOrKill(ctx, id);
  }
}
await check("coupangeats", true);
await check("baemin", false);
process.env.REMOTE_HEADFUL = "none";
await check("coupangeats", false);
console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
