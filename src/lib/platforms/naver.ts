/**
 * 네이버 스마트플레이스 리뷰 전용 인식기.
 *
 * 리뷰 화면은 GraphQL(getReviews)로 data.reviews.items[] 를 받아요. 항목 모양:
 *   { id, author: { displayName }, content: { text, rating }, rating, createdDateTime,
 *     reply: { text, isDeleted } | null, ... }
 * 같은 화면이 'AI 답글 추천'(GetMultipleReviewsReplyCandidates: { id, text }[])도 함께 불러오는데,
 * 자동 인식기는 이 추천 답글 목록을 리뷰로 착각했어요. 그래서 네이버는 이 전용 인식기만 써요.
 *
 * 본문(content.text)에는 리뷰 글만 남겨요. 화면용 꼬리표(더보기·신고하기 등),
 * HTML 태그·엔티티, 보이지 않는 문자가 섞여 오면 걷어내요.
 */
import { dateOf, ratingOf, type ExtractedReview } from "./extract";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** 리뷰 본문이 아닌 화면·시스템 문구 (한 줄 전체가 이것뿐일 때만 지워요) */
const JUNK_LINES = new Set([
  "더보기", "접기", "신고", "신고하기", "공유", "공유하기", "삭제", "수정",
  "도움이 됐어요", "이 리뷰가 도움이 됐어요", "방문자리뷰", "방문자 리뷰",
  "영수증리뷰", "영수증 리뷰", "예약자리뷰", "예약자 리뷰", "블로그리뷰", "블로그 리뷰",
  "AI 추천 답글", "AI 답글 추천", "사장님 답글", "답글 달기", "답글달기",
]);

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
};

/** 리뷰 글만 남기기: 태그·엔티티·보이지 않는 문자·화면 꼬리표 제거, 빈 줄 정리 */
export function cleanNaverText(v: unknown): string | null {
  if (typeof v !== "string") return null;
  let s = v
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m)
    .replace(/[​‌‍﻿]/g, "")
    .replace(/\r\n?/g, "\n");
  const lines: string[] = [];
  for (const raw of s.split("\n")) {
    const line = raw.replace(/[ \t]+/g, " ").trim();
    if (JUNK_LINES.has(line)) continue;
    if (line === "" && (lines.length === 0 || lines[lines.length - 1] === "")) continue;
    if (line !== "" && lines[lines.length - 1] === line) continue; // 같은 줄 반복 제거
    lines.push(line);
  }
  s = lines.join("\n").trim();
  // 본문 끝에 붙은 화면 꼬리표
  s = s.replace(/\s*(더보기|접기|신고하기)$/, "").trim();
  return s || null;
}

/** 네이버 리뷰 항목인지: 리뷰 번호 + 작성자 이름 + 작성일 + (내용 객체 또는 별점). 블로그 글·답글 후보는 제외 */
export function isNaverReview(o: Obj) {
  if (typeof o.__typename === "string" && o.__typename !== "Review") return false;
  if ("personaTypeKey" in o || "personaLengthKey" in o || "lengthPolicy" in o) return false;
  return (
    (typeof o.id === "string" || typeof o.id === "number") &&
    isObj(o.author) &&
    str(o.author.displayName) !== null &&
    typeof o.createdDateTime === "string" &&
    (isObj(o.content) || o.rating !== undefined)
  );
}

export function toNaverReview(o: Obj): ExtractedReview {
  const content = isObj(o.content) ? o.content : {};
  const reply = isObj(o.reply) && o.reply.isDeleted !== true ? cleanNaverText(o.reply.text) : null;
  const visit = isObj(o.bookingDetail) && isObj(o.bookingDetail.bizItem) ? str(o.bookingDetail.bizItem.name) : null;
  return {
    extId: String(o.id),
    author: isObj(o.author) ? str(o.author.displayName) : null,
    rating: ratingOf(o.rating ?? content.rating),
    content: cleanNaverText(content.text) ?? "",
    menu: visit,
    createdAt: dateOf(o.createdDateTime),
    reply,
  };
}

/** 응답 JSON 에서 reviews.items(목록)를 찾아 변환. 추천 답글·반응·통계 응답은 무시해요 */
export function extractNaverReviews(json: unknown): ExtractedReview[] {
  const out: ExtractedReview[] = [];
  const seen = new Set<string>();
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
      for (const it of reviews.items) {
        if (!isObj(it) || !isNaverReview(it)) continue;
        const r = toNaverReview(it);
        if (seen.has(r.extId)) continue;
        seen.add(r.extId);
        out.push(r);
      }
      return;
    }
    for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(json, 0);
  return out;
}
