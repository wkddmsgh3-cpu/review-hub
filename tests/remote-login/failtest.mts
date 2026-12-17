// 브라우저 실행 자체가 실패할 때(launchContext 예외) 잠금이 바로 풀리고, 이후 수집이 정상으로 도는지.
// 사용: TEST_DIR=... [EGRESS_UPSTREAM=...] npx tsx tests/remote-login/failtest.mts
import fs from "node:fs";
import { execSync } from "node:child_process";
const S = process.env.TEST_DIR || "/tmp/review-hub-test";
const DATA = `${S}/faildata`;
fs.rmSync(DATA, { recursive: true, force: true });
process.env.DATA_DIR = DATA;
process.env.REMOTE_BROWSER = "1";
const GOOD = execSync("find /opt/pw-browsers -path '*chromium-*' -name chrome -type f | head -1").toString().trim();
process.env.BROWSER_PATH = "/nonexistent/chrome";
const { db } = await import("../../src/lib/db.ts");
db().prepare("INSERT INTO settings(key,value) VALUES('reviewUrl_naver','https://new.smartplace.naver.com/') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run();
const R = await import("../../src/lib/platforms/remote.ts");
const { syncPlatform } = await import("../../src/lib/platforms/sync.ts");
let pass = 0, fail = 0;
const t = (n: string, ok: boolean, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${n} ${d}`); };
const probe = () => execSync(`DATA_DIR=${DATA} npx tsx tests/remote-login/lockprobe.mts`).toString().trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const t0 = Date.now();
R.startLogin("naver");
let st = R.statusOf("naver") as { phase?: string; message?: string };
while (Date.now() - t0 < 20000 && st.phase !== "error") { await sleep(200); st = R.statusOf("naver") as typeof st; }
t("브라우저 실행 실패 → 실패 사유 표시", st.phase === "error", `${Date.now() - t0}ms: ${st.message}`);
await sleep(300);
t("실행 실패 직후 다른 프로세스가 잠금 획득 가능", probe() === "FREE");
const e = await syncPlatform("naver").then(() => "ok", (x: Error) => x.message);
t("수집도 실행 실패 → 오류로 끝남(멈추지 않음)", e !== "ok", e);
t("수집 실패 후 잠금 해제", probe() === "FREE");
// 브라우저 경로를 고친 뒤 다른 프로세스(워커 역할)의 수집이 막힘 없이 도는지
const out = execSync(`DATA_DIR=${DATA} REMOTE_BROWSER=1 BROWSER_PATH=${GOOD} timeout 150 npx tsx -e 'import("./src/lib/platforms/sync.ts").then(async m=>{try{const r=await m.syncPlatform("naver");console.log("RESULT ok",JSON.stringify(r))}catch(e){console.log("RESULT",e.code||"",e.message)}})' 2>&1 | grep RESULT || true`).toString().trim();
t("실패 뒤 정상 경로로 수집 실행됨(BUSY 아님)", /RESULT/.test(out) && !/BUSY/.test(out), out);
t("그 뒤 잠금 해제", probe() === "FREE");
await R.closeSession("naver");
console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
