// locktest.mjs 가 띄우는 보조 프로세스. 사용: tsx lockworker.mts <mode> <name> [ms]
import fs from "node:fs";
const L = await import("../../src/lib/platforms/lock.ts");
const [mode, name, msArg] = process.argv.slice(2);
const MARK = `${process.env.DATA_DIR}/holder.marker`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let violations = 0;
// 잠금을 쥔 동안 '나 혼자'인지 확인: 표시 파일을 wx(이미 있으면 실패)로 만들어요
async function hold(ms: number) {
  try {
    fs.writeFileSync(MARK, name, { flag: "wx" });
  } catch {
    violations++;
    console.error(`VIOLATION ${name} saw ${fs.readFileSync(MARK, "utf8")}`);
    return;
  }
  const end = Date.now() + ms;
  while (Date.now() < end) {
    L.readLock(); // 갱신·조회가 겹쳐도 깨지지 않는지
    await sleep(1);
  }
  fs.unlinkSync(MARK);
}
if (mode === "contend") {
  const end = Date.now() + Number(msArg || 8000);
  let got = 0;
  while (Date.now() < end) {
    const owner = `${name}:${got}`;
    if (L.tryAcquire(owner, "naver", "sync")) {
      got++;
      await hold(Math.random() * 20);
      L.releaseLock(owner);
    }
    await sleep(Math.random() * 5);
  }
  console.log(JSON.stringify({ name, got, violations }));
} else if (mode === "hold-forever") {
  if (!L.tryAcquire(name, "naver", "login")) process.exit(3);
  fs.writeFileSync(MARK, name, { flag: "wx" });
  console.log("HELD");
  setInterval(() => {}, 1000);
} else if (mode === "wait") {
  const t0 = Date.now();
  const got = await L.acquireWithWait(name, "naver", "sync", Number(msArg || 20000));
  if (!got) {
    console.log(JSON.stringify({ name, got: false }));
    process.exit(0);
  }
  // 죽은 주인이 남긴 표시 파일은 테스트가 지워 줘요. 여기서는 혼자인지만 확인
  await hold(800);
  L.releaseLock(name);
  console.log(JSON.stringify({ name, got: true, waitedMs: Date.now() - t0, violations }));
}
