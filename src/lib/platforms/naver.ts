/**
 * 네이버 스마트플레이스 리뷰 전용 인식기.
 *
 * 리뷰 화면은 GraphQL(getReviews)로 data.reviews.items[] 를 받아요. 항목 모양:
 *   { id, author: { displayName }, content: { text, rating }, rating, createdDateTime,
 *     reply: { text, isDeleted } | null, ... }
 * 같은 화면이 'AI 답글 추천'(GetMultipleReviewsReplyCandidates: { id, text }[])도 함께 불러오는데,
 * 자동 인식기는 이 추천 답글 목록을 리뷰로 착각했어요. 그래서 네이버는 이 전용 인식기만 써요.
 */
import { dateOf, ratingOf, type ExtractedReview } from "./extract";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** 네이버 리뷰 항목인지: 리뷰 번호 + 작성자 객체 + 작성일 + (내용 객체 또는 별점) */
export function isNaverReview(o: Obj) {
  return (
    (typeof o.id === "string" || typeof o.id === "number") &&
    isObj(o.author) &&
    typeof o.createdDateTime === "string" &&
    (isObj(o.content) || o.rating !== undefined)
  );
}

export function toNaverReview(o: Obj): ExtractedReview {
  const content = isObj(o.content) ? o.content : {};
  const reply = isObj(o.reply) && o.reply.isDeleted !== true ? str(o.reply.text) : null;
  const visit = isObj(o.bookingDetail) && isObj(o.bookingDetail.bizItem) ? str(o.bookingDetail.bizItem.name) : null;
  return {
    extId: String(o.id),
    author: isObj(o.author) ? str(o.author.displayName) : null,
    rating: ratingOf(o.rating ?? content.rating),
    content: str(content.text) ?? "",
    menu: visit,
    createdAt: dateOf(o.createdDateTime),
    reply,
  };
}

/** 응답 JSON 에서 reviews.items(목록)를 찾아 변환. 추천 답글·반응·통계 응답은 무시해요 */
export function extractNaverReviews(json: unknown): ExtractedReview[] {
  const out: ExtractedReview[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 8) return;
    if (Array.isArray(v)) {
      // GraphQL 묶음 요청이면 응답이 배열로 와요
      for (const x of v) walk(x, depth + 1);
      return;
    }
    if (!isObj(v)) return;
    const reviews = v.reviews;
    if (isObj(reviews) && Array.isArray(reviews.items)) {
      for (const it of reviews.items) if (isObj(it) && isNaverReview(it)) out.push(toNaverReview(it));
      return;
    }
    for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(json, 0);
  return out;
}
