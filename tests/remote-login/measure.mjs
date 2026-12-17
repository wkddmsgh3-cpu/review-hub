// usage: node measure.mjs <appDir> <label> <port> [dsf]
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
const [dir, label, port, dsf] = process.argv.slice(2);
const S = (process.env.TEST_DIR || "/tmp/review-hub-test");
const DATA = `${S}/mdata-${label}`;
fs.rmSync(DATA, { recursive: true, force: true });
const CG = "/sys/fs/cgroup";
const base = `http://localhost:${port}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BP = execSync("find /opt/pw-browsers/chromium-1243 -name chrome -type f | head -1").toString().trim();
const env = { ...process.env, DATA_DIR: DATA, REMOTE_BROWSER: "1", BROWSER_PATH: BP, APP_PASSWORD: "testpw", NODE_ENV: "production", ...(dsf ? { REMOTE_DSF: dsf } : {}) };
const srv = spawn("bash", ["-c", `echo $$ > ${CG}/memory/rh/cgroup.procs; echo $$ > ${CG}/cpu/rh/cgroup.procs; echo $$ > ${CG}/cpuacct/rh/cgroup.procs; exec npx next start -p ${port}`], { cwd: dir, env, stdio: ["ignore", fs.openSync(`${S}/srv-${label}.log`, "w"), fs.openSync(`${S}/srv-${label}.log`, "a")] });
const rd = (f) => fs.readFileSync(`${CG}/memory/rh/${f}`, "utf8").trim();
const cpuUsage = () => Number(fs.readFileSync(`${CG}/cpuacct/rh/cpuacct.usage`, "utf8").trim()) / 1e9;
let cookie = "";
const H = () => ({ cookie, origin: base, "content-type": "application/json" });
async function waitUp() { for (let i = 0; i < 120; i++) { try { const r = await fetch(`${base}/login`); if (r.ok) return; } catch {} await sleep(500); } throw new Error("server not up"); }
async function post(body) { const r = await fetch(`${base}/api/platforms/naver`, { method: "POST", headers: H(), body: JSON.stringify(body) }); return [r.status, await r.text()]; }
async function run(kind, n) {
  await post({ action: "close" });
  await sleep(1500);
  if (kind === "cold") fs.rmSync(`${DATA}/browser/naver`, { recursive: true, force: true });
  fs.writeFileSync(`${CG}/memory/rh/memory.max_usage_in_bytes`, "0");
  const failBefore = Number(rd("memory.failcnt"));
  const oomBefore = Number((rd("memory.oom_control").match(/oom_kill (\d+)/) || [0, 0])[1]);
  const cpu0 = cpuUsage();
  const t0 = Date.now();
  const [st, txt] = await post({ action: "login" });
  const tLoginResp = Date.now() - t0;
  let first = null, frames = [], ready = null, lastStatus = null;
  while (Date.now() - t0 < 90000) {
    const ts = Date.now();
    let ok = false, size = 0;
    try { const r = await fetch(`${base}/api/platforms/naver/screen?t=${ts}`, { headers: H() }); const b = Buffer.from(await r.arrayBuffer()); ok = r.ok && (r.headers.get("content-type") || "").includes("image"); size = b.length; if (ok) { fs.writeFileSync(`${S}/frames/${label}-${kind}${n}-last.jpg`, b); } } catch {}
    const at = Date.now() - t0;
    if (ok) { first ??= at; frames.push([at, size]); }
    try { const r = await fetch(`${base}/api/platforms/naver/status`, { headers: H() }); if (r.ok) { lastStatus = await r.json(); if (!ready && lastStatus.phase === "ready") ready = at; } } catch {}
    if (ready && first && at - ready > 3000) break;
    if (!lastStatus && first && frames.length > 15 && at > 40000) break;
    await sleep(ok ? 1000 : 1500);
  }
  const final = frames.at(-1)?.[1] ?? 0;
  const stable = frames.find(([, s]) => final && Math.abs(s - final) / final < 0.03 && s > 5000)?.[0] ?? null;
  return {
    label, kind, n, loginHttp: st, loginRespMs: tLoginResp, loginErr: st >= 400 ? txt.slice(0, 120) : undefined,
    firstImageMs: first, firstContentMs: frames.find(([, s]) => s > 5000)?.[0] ?? null, loginScreenMs: ready ?? stable, readyByStatus: ready, frames: frames.length,
    peakMemMB: Math.round(Number(rd("memory.max_usage_in_bytes")) / 1048576), failcnt: Number(rd("memory.failcnt")) - failBefore,
    oomKills: Number((rd("memory.oom_control").match(/oom_kill (\d+)/) || [0, 0])[1]) - oomBefore,
    cpuSec: +(cpuUsage() - cpu0).toFixed(1), phase: lastStatus?.phase, message: lastStatus?.message,
  };
}
fs.mkdirSync(`${S}/frames`, { recursive: true });
try {
  await waitUp();
  const r = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "testpw" }) });
  cookie = (r.headers.get("set-cookie") || "").split(";")[0];
  const out = [];
  for (let i = 1; i <= 3; i++) { out.push(await run("cold", i)); console.log(JSON.stringify(out.at(-1))); }
  for (let i = 1; i <= 3; i++) { out.push(await run("warm", i)); console.log(JSON.stringify(out.at(-1))); }
  await post({ action: "close" });
  fs.writeFileSync(`${S}/result-${label}.json`, JSON.stringify(out, null, 1));
} finally {
  srv.kill("SIGTERM"); await sleep(1500);
  try { execSync(`for p in $(cat ${CG}/memory/rh/cgroup.procs); do kill -9 $p 2>/dev/null; done`); } catch {}
}
