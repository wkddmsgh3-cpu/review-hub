// 여러 프로세스가 동시에 브라우저 잠금을 다툴 때 주인이 항상 하나인지 확인해요.
// 사용: TEST_DIR=... node tests/remote-login/locktest.mjs
import { spawn } from "node:child_process";
import fs from "node:fs";
const DIR = `${process.env.TEST_DIR || "/tmp/review-hub-test"}/lockdata`;
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const env = { ...process.env, DATA_DIR: DIR };
const W = new URL("./lockworker.mts", import.meta.url).pathname;
const run = (args) => {
  const p = spawn("npx", ["tsx", W, ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "", err = "";
  p.stdout.on("data", (d) => (out += d));
  p.stderr.on("data", (d) => (err += d));
  p.done = new Promise((r) => p.on("exit", (code) => r({ code, out, err })));
  p.outText = () => out;
  return p;
};
let pass = 0, fail = 0;
const t = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${n} ${d}`); };

// 1) 6개 프로세스가 8초 동안 잡기·조회·풀기를 계속 반복
const ps = Array.from({ length: 6 }, (_, i) => run(["contend", `p${i}`, "8000"]));
const rs = await Promise.all(ps.map((p) => p.done));
const stats = rs.map((r) => JSON.parse(r.out.trim().split("\n").pop() || "{}"));
const total = stats.reduce((a, s) => a + (s.got || 0), 0);
const viol = stats.reduce((a, s) => a + (s.violations ?? 99), 0) + rs.filter((r) => r.err.includes("VIOLATION")).length;
t("6프로세스 경합: 동시에 주인 둘 없음", viol === 0, `획득 ${total}회, 위반 ${viol}`);
t("6프로세스 경합: 모두 한 번 이상 획득", stats.every((s) => s.got > 0), stats.map((s) => s.got).join(","));

// 2) 주인이 강제 종료(SIGKILL)되면 기다리던 둘 중 하나씩만 이어받는지
const a = run(["hold-forever", "A"]);
for (let i = 0; i < 100 && !a.outText().includes("HELD"); i++) await new Promise((r) => setTimeout(r, 100));
const b = run(["wait", "B", "20000"]);
const c = run(["wait", "C", "20000"]);
await new Promise((r) => setTimeout(r, 2500));
t("주인이 살아 있으면 아무도 못 가져감", !b.outText() && !c.outText() && fs.existsSync(`${DIR}/holder.marker`));
fs.unlinkSync(`${DIR}/holder.marker`); // A 가 남긴 표시 파일 (A 는 곧 죽어요)
// npx → tsx → node 로 이어진 A 의 실제 node 프로세스까지 강제 종료
const { execFileSync } = await import("node:child_process");
const pids = execFileSync("ps", ["-eo", "pid=,args="]).toString().split("\n").filter((l) => l.includes("lockworker.mts hold-forever A")).map((l) => Number(l.trim().split(/\s+/)[0]));
const killedAt = Date.now();
for (const pid of pids) try { process.kill(pid, "SIGKILL"); } catch {}
const [rb, rc] = await Promise.all([b.done, c.done]);
const jb = JSON.parse(rb.out.trim().split("\n").pop()), jc = JSON.parse(rc.out.trim().split("\n").pop());
t("강제 종료 후 둘 다 차례로 획득", jb.got && jc.got);
t("이어받는 동안 주인 둘 없음", jb.violations === 0 && jc.violations === 0 && !rb.err.includes("VIOLATION") && !rc.err.includes("VIOLATION"));
const first = Math.min(jb.waitedMs, jc.waitedMs);
t("죽은 주인 잠금이 바로 풀림(오래된 잠금 기다림 없음)", Date.now() - killedAt < 6000, `첫 획득까지 대기 ${first}ms (그중 2.5초는 일부러 기다린 시간)`);
console.log(`${pass}/${pass + fail} passed`);
if (fail) process.exit(1);
