/**
 * 플랫폼 내부 데이터(JSON)에서 리뷰처럼 생긴 목록을 자동으로 찾아내는 '자동 인식' 파서예요.
 * 플랫폼별 정확한 형식을 아직 모르기 때문에 필드 이름으로 추정해요.
 * 기록 파일(data/captures)을 보고 플랫폼별 전용 파서를 추가하면 정확도가 올라가요.
 */
export type ExtractedReview = {
  extId: string;
  author: string | null;
  rating: number | null;
  content: string;
  menu: string | null;
  createdAt: string | null;
  reply: string | null;
};

type Obj = Record<string, unknown>;

const TEXT_KEYS = ["contents", "content", "reviewContents", "reviewContent", "reviewText", "comment", "body", "text", "review", "message"];
const RATING_KEYS = ["rating", "starScore", "starPoint", "score", "star", "stars", "totalScore", "reviewScore", "rate", "grade", "point"];
const ID_KEYS = ["orderReviewId", "reviewId", "reviewNo", "reviewSeq", "reviewKey", "reviewIdx", "id", "idNo", "no", "seq"];
const AUTHOR_KEYS = ["nickname", "nickName", "memberNickname", "memberNickName", "writerNickname", "writerName", "authorName", "author", "userName", "customerName", "writer", "name"];
const DATE_KEYS = ["createdAt", "createdDate", "createDate", "created", "regDate", "regDt", "registeredAt", "writeDate", "writtenAt", "reviewDate", "created_at", "date"];
const MENU_KEYS = ["menus", "menu", "menuName", "menuNames", "orderMenus", "orderMenu", "orderedMenu", "items", "foods", "orderItems", "orderInfo"];
const REPLY_KEYS = ["ownerReply", "ceoReply", "ceoComment", "ownerComment", "bossComment", "storeReply", "reply", "replies", "comments", "answer", "replyContent", "ownerComments"];

const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** 객체와 그 안쪽 1~2단계 객체에서 키를 찾음 */
function pick(o: Obj, keys: string[], depth = 2): unknown {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== "") return o[k];
  if (depth > 0)
    for (const v of Object.values(o)) if (isObj(v)) {
      const r = pick(v, keys, depth - 1);
      if (r !== undefined) return r;
    }
  return undefined;
}

function textOf(v: unknown): string | null {
  if (typeof v === "string") return v.trim() || null;
  if (isObj(v)) {
    const t = pick(v, TEXT_KEYS, 1);
    return typeof t === "string" ? t.trim() || null : null;
  }
  if (Array.isArray(v)) {
    const parts = v.map(textOf).filter(Boolean);
    return parts.length ? parts.join("\n") : null;
  }
  return null;
}

export function ratingOf(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? parseFloat(v) : NaN;
  if (!isFinite(n) || n < 0) return null;
  if (n <= 5) return n;
  if (n <= 10) return n / 2;
  if (n <= 100) return n / 20;
  return null;
}

export function dateOf(v: unknown): string | null {
  if (typeof v === "number") {
    const ms = v > 1e12 ? v : v * 1000;
    const d = new Date(ms);
    return isNaN(+d) ? null : d.toISOString();
  }
  if (typeof v === "string" && v) {
    const s = v.replace(/\./g, "-").replace(/-$/, "").trim();
    const d = new Date(/^\d{4}-\d{1,2}-\d{1,2}$/.test(s) ? `${s}T00:00:00+09:00` : s);
    return isNaN(+d) ? v : d.toISOString();
  }
  return null;
}

function menuOf(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) {
    const names = v
      .map((m) => (typeof m === "string" ? m : isObj(m) ? pick(m, ["menuName", "dishName", "name", "title", "foodName"], 1) : null))
      .filter((x): x is string => typeof x === "string");
    return names.length ? names.join(", ") : null;
  }
  return null;
}

/** 'AI 답글 추천'처럼 답글 후보 목록은 리뷰가 아니에요 (예: 네이버 reviewReplyCandidates) */
const REPLY_CANDIDATE_KEYS = ["personaTypeKey", "personaLengthKey", "lengthPolicy", "isOutdated"];

function looksLikeReview(o: Obj) {
  if (REPLY_CANDIDATE_KEYS.some((k) => k in o)) return false;
  const t = pick(o, TEXT_KEYS, 1);
  const hasText = typeof t === "string";
  const hasRating = ratingOf(pick(o, RATING_KEYS, 1)) !== null;
  const hasId = pick(o, ID_KEYS, 0) !== undefined;
  // 별점만 남긴 리뷰(내용 없음)도 리뷰 전용 번호가 있으면 리뷰로 봐요 (예: 쿠팡이츠 orderReviewId)
  const strongId = pick(o, ["orderReviewId", "reviewId", "reviewNo"], 0) !== undefined;
  return (hasText && (hasRating || hasId)) || (strongId && hasRating);
}

function toReview(o: Obj): ExtractedReview | null {
  const content = pick(o, TEXT_KEYS, 1);
  const id = pick(o, ID_KEYS, 0);
  if (typeof content !== "string" && id === undefined) return null;
  const rawAuthor = pick(o, AUTHOR_KEYS);
  const createdAt = dateOf(pick(o, DATE_KEYS, 1));
  const text = typeof content === "string" ? content.trim() : "";
  return {
    extId: id !== undefined ? String(id) : `${createdAt ?? ""}:${text.slice(0, 40)}`,
    author: typeof rawAuthor === "string" ? rawAuthor : null,
    rating: ratingOf(pick(o, RATING_KEYS, 1)),
    content: text,
    menu: menuOf(pick(o, MENU_KEYS, 1)),
    createdAt,
    reply: textOf(pick(o, REPLY_KEYS, 0)),
  };
}

/** JSON 안의 모든 배열 중 '리뷰 목록'으로 보이는 것들을 찾아 리뷰로 변환 */
export function extractReviews(json: unknown): ExtractedReview[] {
  const out: ExtractedReview[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 8) return;
    if (Array.isArray(v)) {
      const objs = v.filter(isObj);
      if (objs.length && objs.filter(looksLikeReview).length / objs.length >= 0.6) {
        for (const o of objs) {
          const r = toReview(o);
          if (r) out.push(r);
        }
        return;
      }
      for (const x of v) walk(x, depth + 1);
    } else if (isObj(v)) {
      for (const x of Object.values(v)) walk(x, depth + 1);
    }
  };
  walk(json, 0);
  return out;
}
