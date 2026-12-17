// 다른 프로세스에서 브라우저 잠금을 잡아볼 수 있는지 (잡히면 바로 풀어요). 출력: FREE 또는 BUSY <purpose>
const L = await import("../../src/lib/platforms/lock.ts");
const owner = `probe:${process.pid}`;
if (L.tryAcquire(owner, "probe", "sync")) {
  L.releaseLock(owner);
  console.log("FREE");
} else console.log(`BUSY ${L.readLock()?.purpose ?? "?"}`);
