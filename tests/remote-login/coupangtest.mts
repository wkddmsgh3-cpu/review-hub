// 쿠팡이츠 리뷰 가져오기 시험. 가짜 쿠팡 화면·리뷰 API 로 실제 수집(syncPlatform) 전체를 돌려요. 인터넷 없이 실행돼요.
// 실행: TEST_DIR=/tmp/rh-coupang BROWSER_PATH=... npx tsx tests/remote-login/coupangtest.mts
import fs from "node:fs";
const S = process.env.TEST_DIR || "/tmp/review-hub-coupang";
process.env.DATA_DIR = `${S}/cdata`;
process.env.REMOTE_BROWSER = "1";
process.env.REMOTE_HEADFUL = process.env.REMOTE_HEADFUL ?? "none";
process.env.REVIEWHUB_TEST_FAULTS = "1";
fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
fs.mkdirSync(process.env.DATA_DIR, { recursive: true });
let pass = 0, fail = 0;
const t = (name: string, ok: boolean, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${d}`); };

const C = await import("../../src/lib/platforms/coupang.ts");
const X = await import("../../src/lib/platforms/extract.ts");
const { saveSettings } = await import("../../src/lib/settings.ts");
const { syncPlatform } = await import("../../src/lib/platforms/sync.ts");
const { db } = await import("../../src/lib/db.ts");

// 1) 작은 함수들
const NOW = Date.parse("2026-12-18T15:30:00Z"); // 한국 시간 12/19 00:30
t("한국 날짜", C.kstDate(0, NOW) === "2026-12-19" && C.kstDate(30, NOW) === "2026-11-19");
const sp = C.searchParamsFrom("https://store.coupangeats.com/api/v1/merchant/reviews/search?storeId=777&page=1&size=5&statusType=EXPOSE&startDateTime=2026-12-19&exclusiveEndDateTime=2026-12-19", 30, NOW);
t("조회 조건: 가게번호·기간·쪽 제거", sp?.get("storeId") === "777" && sp?.get("startDateTime") === "2026-11-19" && sp?.get("exclusiveEndDateTime") === "2026-12-19" && sp?.get("statusType") === "EXPOSE" && !sp?.has("page"));
t("가게번호 없으면 null", C.searchParamsFrom("https://store.coupangeats.com/api/v1/merchant/reviews/search?page=1", 30) === null);
const rh = C.reusableHeaders({ "X-Request-Meta": "m", "accept-language": "ko", Cookie: "c", "user-agent": "u", "sec-ch-ua": "x", referer: "r" });
t("다시 보낼 머리글만", JSON.stringify(rh) === JSON.stringify({ "x-request-meta": "m", "accept-language": "ko" }), JSON.stringify(rh));
t("쿠팡 리뷰 주소 판별", C.isCoupangSearch("https://store.coupangeats.com/api/v1/merchant/reviews/search?x=1") && !C.isCoupangSearch("https://evil.com/api/v1/merchant/reviews/search"));

// 2) 쿠팡 응답 형식 인식 (별점만 있는 리뷰·사장님 답글·메뉴)
const sample = { data: { pageNumber: 1, total: 2, content: [
  { orderReviewId: 9001, rating: 5, comment: "맛있어요", customerName: "김**", createdAt: "2026-12-18T12:00:00", orderInfo: [{ dishName: "김치찌개" }, { dishName: "공기밥" }], replies: [{ orderReviewReplyId: 1, comment: "감사합니다" }], statusType: "EXPOSE" },
  { orderReviewId: 9002, rating: 4, comment: null, customerName: "이**", createdAt: "2026-12-17T12:00:00", orderInfo: [{ dishName: "제육" }], replies: [], statusType: "EXPOSE" },
] } };
const ex = X.extractReviews(sample);
t("쿠팡 형식 2개 인식", ex.length === 2, JSON.stringify(ex.map((r) => r.extId)));
t("번호·작성자·메뉴·답글", ex[0]?.extId === "9001" && ex[0]?.author === "김**" && ex[0]?.menu === "김치찌개, 공기밥" && ex[0]?.reply === "감사합니다" && ex[0]?.rating === 5);
t("별점만 있는 리뷰도 인식", ex[1]?.extId === "9002" && ex[1]?.content === "" && ex[1]?.rating === 4 && ex[1]?.reply === null);

// 3) 실제 수집 흐름: 가짜 리뷰 화면은 처음에 '오늘'만 불러와요
const ago = [0, 1, 2, 3, 5, 8, 10, 15, 20, 25, 29, 35, 45];
const all = ago.map((d, i) => ({ orderReviewId: 5000 + i, rating: (i % 5) + 1, comment: i === 4 ? null : `리뷰 ${i}`, customerName: `손님${i}`, createdAt: `${C.kstDate(d)}T12:00:00`, orderInfo: [{ dishName: `메뉴${i}` }], replies: i % 3 ? [] : [{ orderReviewReplyId: i, comment: `답글 ${i}` }], statusType: "EXPOSE" }));
let mode: "ok" | "limit7" | "nofetch" | "stall" = "ok";
const calls: string[] = [];
let headerMissing = 0;
(globalThis as Record<string, unknown>).__reviewhubTestContext = async (ctx: import("playwright-core").BrowserContext) => {
  await ctx.route("https://store.coupangeats.com/merchant/management/reviews/777", (r) =>
    r.fulfill({ status: 200, contentType: "text/html", body: mode === "nofetch" ? "<p>no store</p>" :
      `<p>reviews</p><script>fetch("/api/v1/merchant/reviews/search?storeId=777&page=1&size=5&statusType=EXPOSE&startDateTime=${C.kstDate(0)}&exclusiveEndDateTime=${C.kstDate(0)}",{headers:{"X-Request-Meta":"meta123","accept-language":"ko-KR"}})</script>` }));
  await ctx.route("https://store.coupangeats.com/api/v1/merchant/reviews/search?**", async (r) => {
    const u = new URL(r.request().url());
    calls.push(u.search);
    const h = await r.request().allHeaders();
    if (h["x-request-meta"] !== "meta123") { headerMissing++; return r.fulfill({ status: 403, contentType: "application/json", body: '{"error":{"message":"denied"}}' }); }
    const start = u.searchParams.get("startDateTime")!, end = u.searchParams.get("exclusiveEndDateTime")!;
    const days = (Date.parse(end) - Date.parse(start)) / 86400_000;
    if (mode === "limit7" && days > 7) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: null, error: { message: "조회 기간 초과" } }) });
    const size = Number(u.searchParams.get("size")), page = Number(u.searchParams.get("page"));
    // 응답 없음: 둘째 쪽부터 쿠팡이 연결만 잡고 답하지 않는 상황
    if (mode === "stall" && page >= 2 && start !== end) return new Promise<void>(() => {});
    const hit = all.filter((x) => x.createdAt.slice(0, 10) >= start && x.createdAt.slice(0, 10) <= end);
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { pageNumber: page, total: hit.length, content: hit.slice((page - 1) * size, page * size) }, error: null }) });
  });
};
saveSettings({ reviewUrl_coupangeats: "https://store.coupangeats.com/merchant/management/reviews/777" });
const count = () => (db().prepare("SELECT COUNT(*) c FROM reviews WHERE platform='coupangeats'").get() as { c: number }).c;

const r1 = await syncPlatform("coupangeats");
const want30 = ago.filter((d) => d <= 30).length;
t("최근 30일 리뷰 모두 가져옴", r1.found === want30 && count() === want30, `found=${r1.found} db=${count()} 기대=${want30} 요청=${calls.length}`);
t("화면의 머리글을 그대로 사용", headerMissing === 0);
t("5개씩 쪽마다 조회", calls.filter((c) => /startDateTime=/.test(c) && !c.includes(`startDateTime=${C.kstDate(0)}`)).length === Math.ceil(want30 / 5));
const one = db().prepare("SELECT * FROM reviews WHERE platform='coupangeats' AND ext_id='5000'").get() as { reply: string; menu: string; author: string } | undefined;
t("답글·메뉴·작성자 저장", one?.reply === "답글 0" && one?.menu === "메뉴0" && one?.author === "손님0", JSON.stringify(one));

db().prepare("DELETE FROM reviews WHERE platform='coupangeats'").run();
mode = "limit7"; calls.length = 0;
const r2 = await syncPlatform("coupangeats");
const want7 = ago.filter((d) => d <= 7).length;
t("긴 기간 거절되면 7일로 다시", r2.found === want7, `found=${r2.found} 기대=${want7}`);

mode = "nofetch"; calls.length = 0;
const r3 = await syncPlatform("coupangeats").then((r) => ({ ok: true as const, r }), (e) => ({ ok: false as const, e: String(e) }));
const logs = db().prepare("SELECT message FROM logs ORDER BY rowid DESC LIMIT 3").all() as { message: string }[];
t("가게 화면이 리뷰를 안 부르면 이유를 기록", r3.ok && r3.r.found === 0 && logs.some((l) => l.message.includes("리뷰 화면이 리뷰를 불러오지 않았어요")), JSON.stringify(logs.map((l) => l.message)));

// Codex 지적: 쿠팡이 답하지 않아도 시간 제한 안에 끝나고 잠금이 풀려야 해요
db().prepare("DELETE FROM reviews WHERE platform='coupangeats'").run();
mode = "stall"; calls.length = 0;
process.env.COUPANG_REQUEST_TIMEOUT_MS = "3000";
const t0 = Date.now();
const r4 = await syncPlatform("coupangeats").then((r) => ({ ok: true as const, r }), (e) => ({ ok: false as const, e: String(e) }));
const took = Date.now() - t0;
const L = await import("../../src/lib/platforms/lock.ts");
const lockFree = !!L.tryAcquire("after-stall", "coupangeats", "sync");
L.releaseLock("after-stall");
const log4 = (db().prepare("SELECT message FROM logs ORDER BY rowid DESC LIMIT 2").all() as { message: string }[]).map((l) => l.message);
t("응답 없으면 시간 제한 안에 끝남", r4.ok && took < 60_000 && log4.some((m) => m.includes("쿠팡 응답이 없어서 멈췄어요")), `${took}ms ${JSON.stringify(log4)}`);
t("멈춘 뒤에도 받은 쪽은 저장", r4.ok && r4.r.found === 5, r4.ok ? `found=${r4.r.found}` : r4.e);
t("멈춘 뒤 잠금 해제", lockFree);
t("응답 없음은 7일로 다시 하지 않음", calls.filter((c) => c.includes(`startDateTime=${C.kstDate(7)}`)).length === 0);
delete process.env.COUPANG_REQUEST_TIMEOUT_MS;

console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
