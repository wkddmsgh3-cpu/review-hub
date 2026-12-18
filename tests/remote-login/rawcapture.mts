// 진단용 원본 저장(CAPTURE_RAW=1): 인식기가 모르는 형식이어도 원본을 남기는지, 제한(같은 사이트·크기·주소에 review)은 그대로인지.
// 사용: TEST_DIR=... npx tsx tests/remote-login/rawcapture.mts
process.env.DATA_DIR = `${process.env.TEST_DIR || "/tmp/review-hub-test"}/rdata`;
process.env.CAPTURE_RAW = "1";
const { readReviews } = await import("../../src/lib/platforms/sync.ts");
let pass = 0, fail = 0;
const t = (n: string, ok: boolean, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${n} ${d}`); };
const res = (url: string, body: unknown, o: { type?: string; ct?: string; len?: number } = {}) => {
  const buf = Buffer.from(JSON.stringify(body));
  return {
    url: () => url,
    request: () => ({ resourceType: () => o.type ?? "fetch" }),
    headers: () => ({ "content-type": o.ct ?? "application/json", "content-length": String(o.len ?? buf.length) }),
    body: async () => buf,
  } as never;
};
const unknownFmt = { data: { items: [{ foo: 1, bar: "x" }] } };
const r1 = await readReviews("naver", res("https://new.smartplace.naver.com/api/reviews/list?page=1", unknownFmt));
t("모르는 형식이어도 원본 저장", !!r1?.raw && r1.reviews.length === 0 && r1.raw.url === "https://new.smartplace.naver.com/api/reviews/list");
t("주소에 review 없으면 저장 안 함", (await readReviews("naver", res("https://new.smartplace.naver.com/api/profile", unknownFmt))) === null);
t("다른 사이트 응답은 읽지 않음", (await readReviews("naver", res("https://evil.example.com/api/reviews", unknownFmt))) === null);
t("너무 큰 응답은 읽지 않음", (await readReviews("naver", res("https://new.smartplace.naver.com/api/reviews", unknownFmt, { len: 50 * 1024 * 1024 }))) === null);
t("문서 요청은 읽지 않음", (await readReviews("naver", res("https://new.smartplace.naver.com/api/reviews", unknownFmt, { type: "document" }))) === null);
console.log(`${pass}/${pass + fail} passed`);
if (fail) process.exit(1);
