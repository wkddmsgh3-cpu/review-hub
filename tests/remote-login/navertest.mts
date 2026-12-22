// 네이버 스마트플레이스 리뷰 인식 시험. 가짜 리뷰 화면·GraphQL 로 실제 수집(syncPlatform) 전체를 돌려요. 인터넷 없이 실행돼요.
// 실행: TEST_DIR=/tmp/rh-naver BROWSER_PATH=... npx tsx tests/remote-login/navertest.mts
import fs from "node:fs";
const S = process.env.TEST_DIR || "/tmp/review-hub-naver";
process.env.DATA_DIR = `${S}/ndata`;
process.env.REMOTE_BROWSER = "1";
process.env.REMOTE_HEADFUL = process.env.REMOTE_HEADFUL ?? "none";
process.env.REVIEWHUB_TEST_FAULTS = "1";
fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
fs.mkdirSync(process.env.DATA_DIR, { recursive: true });
let pass = 0, fail = 0;
const t = (name: string, ok: boolean, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${d}`); };

const N = await import("../../src/lib/platforms/naver.ts");
const X = await import("../../src/lib/platforms/extract.ts");
const { saveSettings } = await import("../../src/lib/settings.ts");
const { syncPlatform } = await import("../../src/lib/platforms/sync.ts");
const { db } = await import("../../src/lib/db.ts");

// 실제 화면의 getReviews(CommonReviewFields) 모양을 줄인 것
const review = (i: number, opts: { reply?: string | null; text?: string | null; deleted?: boolean } = {}) => ({
  __typename: "Review",
  id: `65a0000000000000000000${String(i).padStart(2, "0")}`,
  author: { displayName: `손님${i}`, reviewCount: 3, imageCount: 0, profileImage: null, visitCount: 1, userId: `u${i}` },
  placeDetail: { id: "123" },
  bookingDetail: null,
  content: { text: opts.text === undefined ? `손님 리뷰 ${i} 맛있어요` : opts.text, mediaItems: [], rating: null, tags: { votedKeywords: [] }, textGradeInspection: null },
  reply: opts.reply ? { text: opts.reply, isSuspended: false, isQualified: true, createdDateTime: "2026-12-17T10:00:00+09:00", isDeleted: !!opts.deleted, replierDisplayName: "사장님" } : null,
  reactionStat: { id: "r", targetId: "t", totalCount: 0, sortedTypeCountEntries: [] },
  createdDateTime: `2026-12-${String(10 + i).padStart(2, "0")}T12:00:00+09:00`,
  rating: i % 2 ? 5 : null,
  hasReply: !!opts.reply,
  hasText: opts.text !== null,
});
const items = [
  review(1, { reply: "찾아주셔서 감사합니다" }),
  review(2),
  review(3, { text: null }),
  review(4, { reply: "지운 답글", deleted: true }),
];
const reviewsBody = { data: { reviews: { totalCount: items.length, items } } };
// 같은 화면이 함께 부르는 'AI 답글 추천' 응답 (예전 자동 인식이 이것을 리뷰로 저장했어요)
const candidatesBody = { data: { multipleReviewsReplyCandidatesMapEntry: items.map((it, k) => ({ key: it.id, value: [
  { id: `cand-${k}-a`, text: `AI 추천 답글 ${k} 첫째`, isOutdated: false, status: "DONE", type: "AI", lengthPolicy: "SHORT", personaTypeKey: "KIND", personaLengthKey: "S" },
  { id: `cand-${k}-b`, text: `AI 추천 답글 ${k} 둘째`, isOutdated: false, status: "DONE", type: "AI", lengthPolicy: "LONG", personaTypeKey: "KIND", personaLengthKey: "L" },
] })) } };

// 1) 인식기 단위
const ex = N.extractNaverReviews(reviewsBody);
t("네이버 리뷰 4개 인식", ex.length === 4, JSON.stringify(ex.map((r) => r.extId)));
t("내용은 손님 리뷰, 답글은 사장님 답글", ex[0]?.content === "손님 리뷰 1 맛있어요" && ex[0]?.reply === "찾아주셔서 감사합니다" && ex[0]?.author === "손님1", JSON.stringify(ex[0]));
t("답글 없는 리뷰는 답글 비움", ex[1]?.reply === null && ex[1]?.content === "손님 리뷰 2 맛있어요");
t("글 없는 리뷰도 저장(내용 빈칸)", ex[2]?.content === "" && ex[2]?.extId === items[2].id);
t("삭제된 답글은 답글로 안 봄", ex[3]?.reply === null);
t("작성일·별점", ex[0]?.createdAt === "2026-12-11T03:00:00.000Z" && ex[0]?.rating === 5 && ex[1]?.rating === null);
t("추천 답글 응답은 네이버 인식기에서 0개", N.extractNaverReviews(candidatesBody).length === 0);
t("추천 답글 응답은 자동 인식기에서도 0개", X.extractReviews(candidatesBody).length === 0);
t("묶음(배열) 응답도 인식", N.extractNaverReviews([candidatesBody, reviewsBody]).length === 4);

// 본문에 섞인 화면 문구·태그 걷어내기
const dirty = { data: { reviews: { items: [
  review(5, { text: "방문자리뷰\n칼칼하고 <b>맛있어요</b> &amp; 친절해요<br>볶음밥까지 든든해요\n볶음밥까지 든든해요\n더보기\n신고하기" }),
  review(6, { text: "  \n\n공유하기\n" }),
  { ...review(7), __typename: "BlogReview" },
  { ...review(8), author: { reviewCount: 1 } },
  review(5, { text: "중복 항목" }),
] } } };
const dex = N.extractNaverReviews(dirty);
t("본문만 깔끔히: 꼬리표·태그·반복 줄 제거", dex[0]?.content === "칼칼하고 맛있어요 & 친절해요\n볶음밥까지 든든해요", JSON.stringify(dex[0]?.content));
t("꼬리표뿐인 본문은 빈칸", dex[1]?.content === "");
t("블로그 글·작성자 이름 없는 항목·중복 제외", dex.length === 2, JSON.stringify(dex.map((r) => r.extId)));

// 2) 실제 수집 흐름 + 예전에 잘못 저장된 줄 정리
const ins = db().prepare(
  "INSERT INTO reviews (id, platform, ext_id, author, rating, content, created_at, reply, reply_status, demo, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
);
for (let k = 0; k < 3; k++) ins.run(`naver:cand-${k}-a`, "naver", `cand-${k}-a`, null, null, `AI 추천 답글 ${k} 첫째`, null, null, "none", 0, "2026-12-17T00:00:00Z");
ins.run("naver:cand-9-posted", "naver", "cand-9-posted", null, null, "답글 등록까지 한 줄", null, "등록한 답글", "posted", 0, "2026-12-17T00:00:00Z");
ins.run("naver:junk-rated", "naver", "junk-rated", null, 5, "별점만 붙은 잘못 저장된 줄", null, null, "none", 0, "2026-12-17T00:00:00Z");
ins.run("naver:demo-1", "naver", "demo-1", null, null, "예시 리뷰", null, null, "none", 1, "2026-12-17T00:00:00Z");
ins.run("baemin:x1", "baemin", "x1", null, null, "배민 줄", null, null, "none", 0, "2026-12-17T00:00:00Z");

let mode: "ok" | "candidatesOnly" = "candidatesOnly";
(globalThis as Record<string, unknown>).__reviewhubTestContext = async (ctx: import("playwright-core").BrowserContext) => {
  await ctx.route("https://new.smartplace.naver.com/bizes/place/123/reviews", (r) =>
    r.fulfill({ status: 200, contentType: "text/html", body: `<p>reviews</p><script>
      const q = (b) => fetch("/graphql", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
      ${mode === "ok" ? 'q({ operationName: "getReviews" });' : ""}
      q({ operationName: "GetMultipleReviewsReplyCandidates" });
    </script>` }));
  await ctx.route("https://new.smartplace.naver.com/graphql", async (r) => {
    const op = (JSON.parse(r.request().postData() || "{}") as { operationName?: string }).operationName;
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(op === "getReviews" ? reviewsBody : candidatesBody) });
  });
};
saveSettings({ reviewUrl_naver: "https://new.smartplace.naver.com/bizes/place/123/reviews" });
const naverRows = () => db().prepare("SELECT * FROM reviews WHERE platform='naver' ORDER BY id").all() as { id: string; content: string; reply: string | null; author: string | null; demo: number }[];

// 진짜 리뷰를 못 받은 수집에서는 아무것도 지우지 않아요
const r0 = await syncPlatform("naver");
t("추천 답글만 오면 리뷰 0개", r0.found === 0, `found=${r0.found}`);
t("진짜 리뷰를 못 받으면 정리하지 않음", naverRows().length === 6, `rows=${naverRows().length}`);

mode = "ok";
const r1 = await syncPlatform("naver");
const rows = naverRows();
t("수집: 진짜 리뷰 4개", r1.found === 4, `found=${r1.found}`);
t("추천 답글은 리뷰로 저장 안 됨", !rows.some((x) => x.content.includes("AI 추천 답글")), JSON.stringify(rows.map((x) => x.id)));
const one = rows.find((x) => x.id === `naver:${items[0].id}`);
t("저장: 손님 리뷰·사장님 답글·작성자", one?.content === "손님 리뷰 1 맛있어요" && one?.reply === "찾아주셔서 감사합니다" && one?.author === "손님1", JSON.stringify(one));
t("답글 등록까지 한 줄·예시 줄은 남김", rows.some((x) => x.id === "naver:cand-9-posted") && rows.some((x) => x.id === "naver:demo-1"));
t("다른 플랫폼 줄은 그대로", (db().prepare("SELECT COUNT(*) c FROM reviews WHERE platform='baemin'").get() as { c: number }).c === 1);
const logs = (db().prepare("SELECT message FROM logs ORDER BY rowid DESC LIMIT 5").all() as { message: string }[]).map((l) => l.message);
t("정리 개수 기록", logs.some((m) => m.includes("AI 추천 답글 4개를 정리")), JSON.stringify(logs));
const r2 = await syncPlatform("naver");
t("다시 수집해도 중복 없음", r2.found === 4 && naverRows().length === 6, `rows=${naverRows().length}`);

console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
