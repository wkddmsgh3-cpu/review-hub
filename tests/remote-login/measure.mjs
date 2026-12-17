// 1 vCPU·1GB(cgroup v1) 안에서 네이버 로그인 창을 첫 실행 3회·재실행 3회 측정해요. 버전 비교용.
// 사용(root): node tests/remote-login/measure.mjs <앱 폴더> <이름> <포트> [worker]
//   worker 를 붙이면 워커(src/worker.ts)도 같은 cgroup 안에서 함께 띄워요.
// 판정 기준은 두 버전 모두 같아요 — 앱 내부 신호를 쓰지 않고 /screen 으로 받은 화면만 봐요.
//   첫 유효 화면: 빈 화면이 아닌 첫 이미지 (밝기 표준편차 > 8)
//   로그인 입력 준비: 네이버 로그인 버튼의 초록색(#03C75A 근처) 픽셀이 1500개 이상 보이는 첫 화면
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(`${process.cwd()}/package.json`);
const sharp = require("sharp");
const [dir, label, port, withWorker] = process.argv.slice(2);
const S = process.env.TEST_DIR || "/tmp/review-hub-test";
const DATA = `${S}/mdata-${label}`;
fs.rmSync(DATA, { recursive: true, force: true });
fs.mkdirSync(`${S}/frames`, { recursive: true });
const CG = "/sys/fs/cgroup";
const base = `http://localhost:${port}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BP = execSync("find /opt/pw-browsers -path '*chromium-*' -name chrome -type f | head -1").toString().trim();
const env = { ...process.env, DATA_DIR: DATA, REMOTE_BROWSER: "1", BROWSER_PATH: BP, APP_PASSWORD: "testpw", NODE_ENV: "production" };
const inCg = `echo $$ > ${CG}/memory/rh/cgroup.procs; echo $$ > ${CG}/cpu/rh/cgroup.procs; echo $$ > ${CG}/cpuacct/rh/cgroup.procs;`;
const logf = fs.openSync(`${S}/srv-${label}.log`, "w");
const srv = spawn("bash", ["-c", `${inCg} exec npx next start -p ${port}`], { cwd: dir, env, stdio: ["ignore", logf, logf] });
let worker = null;
const rd = (f) => fs.readFileSync(`${CG}/memory/rh/${f}`, "utf8").trim();
const cpuUsage = () => Number(fs.readFileSync(`${CG}/cpuacct/rh/cpuacct.usage`, "utf8").trim()) / 1e9;
const vm = () => Object.fromEntries(fs.readFileSync("/proc/vmstat", "utf8").split("\n").filter((l) => /^pswp(in|out) /.test(l)).map((l) => l.split(" ")).map(([k, v]) => [k, Number(v)]));
let cookie = "";
const H = () => ({ cookie, origin: base, "content-type": "application/json" });
async function waitUp() { for (let i = 0; i < 120; i++) { try { if ((await fetch(`${base}/login`)).ok) return; } catch {} await sleep(500); } throw new Error("server not up"); }
async function post(body) { const r = await fetch(`${base}/api/platforms/naver`, { method: "POST", headers: H(), body: JSON.stringify(body) }); return [r.status, await r.text()]; }

async function analyse(buf) {
  const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
  let green = 0, sum = 0, sum2 = 0;
  const n = info.width * info.height;
  for (let i = 0; i < data.length; i += info.channels) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    if (r < 60 && g > 165 && g < 230 && b > 55 && b < 135) green++;
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    sum += y; sum2 += y * y;
  }
  const sd = Math.sqrt(Math.max(0, sum2 / n - (sum / n) ** 2));
  return { green, sd };
}

async function run(kind, n) {
  await post({ action: "close" });
  await sleep(2000);
  if (kind === "cold") fs.rmSync(`${DATA}/browser/naver`, { recursive: true, force: true });
  fs.writeFileSync(`${CG}/memory/rh/memory.max_usage_in_bytes`, "0");
  const failBefore = Number(rd("memory.failcnt"));
  const oomBefore = Number((rd("memory.oom_control").match(/oom_kill (\d+)/) || [0, 0])[1]);
  const cpu0 = cpuUsage();
  const vm0 = vm();
  const t0 = Date.now();
  const [st, txt] = await post({ action: "login" });
  let firstValid = null, ready = null, frames = 0;
  while (Date.now() - t0 < 90000) {
    try {
      const r = await fetch(`${base}/api/platforms/naver/screen?t=${Date.now()}`, { headers: H(), signal: AbortSignal.timeout(15000) });
      const b = Buffer.from(await r.arrayBuffer());
      const at = Date.now() - t0;
      if (r.ok && (r.headers.get("content-type") || "").includes("image")) {
        frames++;
        const a = await analyse(b);
        if (firstValid === null && a.sd > 8) { firstValid = at; fs.writeFileSync(`${S}/frames/${label}-${kind}${n}-first.jpg`, b); }
        if (ready === null && a.green >= 1500) { ready = at; fs.writeFileSync(`${S}/frames/${label}-${kind}${n}-ready.jpg`, b); }
      }
    } catch { /* 다음에 다시 */ }
    if (ready !== null) break;
    await sleep(500);
  }
  const vm1 = vm();
  const peak = Number(rd("memory.max_usage_in_bytes"));
  return {
    label, worker: !!withWorker, kind, n, loginHttp: st, loginErr: st >= 400 ? txt.slice(0, 120) : undefined,
    firstValidMs: firstValid, loginReadyMs: ready, frames,
    cpuSec: +(cpuUsage() - cpu0).toFixed(1),
    peakMemMB: Math.round(peak / 1048576), minFreeMB: Math.round((1073741824 - peak) / 1048576),
    failcnt: Number(rd("memory.failcnt")) - failBefore,
    oomKills: Number((rd("memory.oom_control").match(/oom_kill (\d+)/) || [0, 0])[1]) - oomBefore,
    swapIn: vm1.pswpin - vm0.pswpin, swapOut: vm1.pswpout - vm0.pswpout,
  };
}
try {
  await waitUp();
  const r = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "testpw" }) });
  cookie = (r.headers.get("set-cookie") || "").split(";")[0];
  await fetch(`${base}/api/platforms`, { headers: H() }); // DB 준비
  if (withWorker) {
    // 측정 중 수집이 끼어들지 않게 59분 간격으로 두고, 워커는 메모리·CPU만 함께 차지해요
    const Database = require("better-sqlite3");
    const db = new Database(`${DATA}/app.db`);
    db.prepare("INSERT INTO settings(key,value) VALUES('reviewSyncMinutes','59') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run();
    db.close();
    const wl = fs.openSync(`${S}/worker-${label}.log`, "w");
    worker = spawn("bash", ["-c", `${inCg} exec npx tsx src/worker.ts`], { cwd: dir, env, stdio: ["ignore", wl, wl] });
    await sleep(8000);
  }
  const out = [];
  for (let i = 1; i <= 3; i++) { out.push(await run("cold", i)); console.log(JSON.stringify(out.at(-1))); }
  for (let i = 1; i <= 3; i++) { out.push(await run("warm", i)); console.log(JSON.stringify(out.at(-1))); }
  await post({ action: "close" });
  fs.writeFileSync(`${S}/result-${label}.json`, JSON.stringify(out, null, 1));
} finally {
  srv.kill("SIGTERM");
  worker?.kill("SIGTERM");
  await sleep(1500);
  try { execSync(`for p in $(cat ${CG}/memory/rh/cgroup.procs); do kill -9 $p 2>/dev/null; done`); } catch {}
}
