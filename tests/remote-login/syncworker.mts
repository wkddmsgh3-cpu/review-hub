// ownertest.mjs 가 띄우는 워커 역할 프로세스: 리뷰 수집 1회. 사용: tsx syncworker.mts <플랫폼>
const APP = process.env.APP_DIR || process.cwd();
console.log(`PID ${process.pid}`);
const { syncPlatform } = await import(`${APP}/src/lib/platforms/sync.ts`);
try {
  const r = await syncPlatform(process.argv[2] as "naver");
  console.log(`RESULT ${JSON.stringify({ ok: true, ...r })}`);
} catch (e) {
  console.log(`RESULT ${JSON.stringify({ ok: false, error: String((e as Error)?.message ?? e).slice(0, 200), code: (e as { code?: string }).code })}`);
}
process.exit(0);
