import type { Page, Request } from "playwright-core";

/**
 * 쿠팡이츠 리뷰 가져오기 보조.
 *
 * 쿠팡이츠 리뷰 화면은 처음 열 때 "오늘" 하루치 리뷰만 5개씩 불러와요
 * (/api/v1/merchant/reviews/search, 시작일·끝일 모두 오늘). 그래서 화면만 열어서는 지난 리뷰를 못 봐요.
 * 화면이 스스로 보낸 첫 요청에서 가게 번호와 머리글을 그대로 가져와, 같은 주소로 최근 N일을 쪽마다 차례로 불러와요.
 * 응답은 수집 쪽(readReviews)이 평소처럼 읽어요. 이 파일은 요청만 보내요.
 */

export const COUPANG_SEARCH_PATH = "/api/v1/merchant/reviews/search";
/** 한 번에 가져올 기간(일). 화면과 같은 방식으로 5개씩, 쪽 수에는 상한을 둬요 */
export const COUPANG_DAYS = Math.max(1, Math.min(180, Number(process.env.COUPANG_REVIEW_DAYS) || 30));
const PAGE_SIZE = 5;
const MAX_PAGES = 40;
/** 한 쪽(요청+본문 읽기) 시간 제한과 전체 조회 기한. 넘으면 멈추고 브라우저 정리·잠금 해제로 넘어가요 */
const requestMs = () => Math.max(1000, Number(process.env.COUPANG_REQUEST_TIMEOUT_MS) || 15_000);
const totalMs = () => Math.max(2000, Number(process.env.COUPANG_TOTAL_TIMEOUT_MS) || 120_000);

/** 한국 시간 기준 yyyy-MM-dd (오늘에서 daysAgo 일 전) */
export function kstDate(daysAgo = 0, now = Date.now()) {
  const d = new Date(now + 9 * 3600_000 - daysAgo * 86400_000);
  return d.toISOString().slice(0, 10);
}

export function isCoupangSearch(url: string) {
  try {
    const u = new URL(url);
    return u.hostname === "store.coupangeats.com" && u.pathname === COUPANG_SEARCH_PATH;
  } catch {
    return false;
  }
}

/** fetch 로 다시 보낼 수 있는 머리글만 (브라우저가 직접 정하는 것은 빼요) */
export function reusableHeaders(h: Record<string, string>) {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) {
    const key = k.toLowerCase();
    if (/^(host|cookie|user-agent|referer|origin|content-length|connection|accept-encoding)$/.test(key)) continue;
    if (key.startsWith("sec-") || key.startsWith(":")) continue;
    out[key] = v;
  }
  return out;
}

/** 첫 요청 주소에서 다시 보낼 기본 조건을 만들어요 */
export function searchParamsFrom(firstUrl: string, days: number, now = Date.now()) {
  const u = new URL(firstUrl);
  const storeId = u.searchParams.get("storeId");
  if (!storeId || !/^\d+$/.test(storeId)) return null;
  const p = new URLSearchParams();
  for (const [k, v] of u.searchParams) if (k !== "page") p.set(k, v);
  p.set("storeId", storeId);
  p.set("size", String(PAGE_SIZE));
  p.set("startDateTime", kstDate(days, now));
  p.set("exclusiveEndDateTime", kstDate(0, now));
  return p;
}

export type CoupangFetchResult = { storeId: string | null; pages: number; total: number | null; error?: string };

/**
 * 리뷰 화면이 보낸 첫 리뷰 요청을 기다렸다가(이미 지나갔으면 넘겨받은 것을 써요) 최근 N일을 쪽마다 불러와요.
 * firstRequest: page.goto 전에 걸어 둔 waitForRequest 결과
 */
export async function fetchCoupangReviews(page: Page, firstRequest: Request | null, days = COUPANG_DAYS): Promise<CoupangFetchResult> {
  if (!firstRequest) return { storeId: null, pages: 0, total: null, error: "리뷰 화면이 리뷰를 불러오지 않았어요 (가게가 선택된 리뷰 화면인지 확인해주세요)" };
  const headers = reusableHeaders(await firstRequest.allHeaders().catch(() => firstRequest.headers()));
  const deadline = Date.now() + totalMs();
  for (const d of [days, 7]) {
    const params = searchParamsFrom(firstRequest.url(), d);
    if (!params) return { storeId: null, pages: 0, total: null, error: "가게 번호를 찾지 못했어요" };
    const left = deadline - Date.now();
    if (left <= 0) return { storeId: params.get("storeId"), pages: 0, total: null, error: "조회 시간이 너무 오래 걸렸어요" };
    const run = page.evaluate(
      async ({ path, query, headers, size, maxPages, reqMs, until }) => {
        let pages = 0;
        let total: number | null = null;
        for (let n = 1; n <= maxPages; n++) {
          if (Date.now() > until) return { pages, total, error: "조회 시간이 너무 오래 걸렸어요" };
          const q = new URLSearchParams(query);
          q.set("page", String(n));
          // 요청과 본문 읽기 모두 이 시간 안에 끝나야 해요 (중단 신호는 본문 읽기도 멈춰요)
          const ac = new AbortController();
          const timer = setTimeout(() => ac.abort(), Math.min(reqMs, Math.max(1, until - Date.now())));
          let j: { error?: { message?: string }; data?: unknown } | null = null;
          try {
            const res = await fetch(`${path}?${q}`, { headers, credentials: "same-origin", signal: ac.signal });
            pages++;
            if (!res.ok) return { pages, total, error: `HTTP ${res.status}` };
            j = await res.json().catch((e) => {
              if (ac.signal.aborted) throw e;
              return null;
            });
          } catch {
            return { pages, total, error: ac.signal.aborted ? "쿠팡 응답이 없어서 멈췄어요" : "요청을 보내지 못했어요" };
          } finally {
            clearTimeout(timer);
          }
          if (!j || j.error) return { pages, total, error: j?.error?.message || "응답을 읽지 못했어요" };
          const data = (j.data ?? j) as { content?: unknown; total?: unknown };
          const content = Array.isArray(data?.content) ? data.content : [];
          if (typeof data?.total === "number") total = data.total as number;
          if (!content.length) break;
          if (total !== null && n * size >= total) break;
          // 화면이 스크롤로 더 불러오는 것과 비슷한 간격
          await new Promise((ok) => setTimeout(ok, 400 + Math.random() * 400));
        }
        return { pages, total, error: undefined as string | undefined };
      },
      { path: COUPANG_SEARCH_PATH, query: params.toString(), headers, size: PAGE_SIZE, maxPages: MAX_PAGES, reqMs: requestMs(), until: Date.now() + left },
    );
    // 화면이 멈춰 page.evaluate 자체가 끝나지 않을 때를 위한 바깥쪽 기한 (넘으면 수집 쪽이 브라우저를 닫아요)
    let timer: NodeJS.Timeout | undefined;
    const r = await Promise.race([
      run,
      new Promise<{ pages: number; total: null; error: string }>((ok) => {
        timer = setTimeout(() => ok({ pages: 0, total: null, error: "조회 시간이 너무 오래 걸렸어요" }), left + 5000);
      }),
    ]).finally(() => clearTimeout(timer));
    run.catch(() => {});
    // 첫 쪽에서 쿠팡이 기간을 거절하면 7일로 한 번 더 (응답 없음·시간 초과는 다시 하지 않아요)
    if (r.error && r.pages === 1 && d !== 7 && !/멈췄|오래|보내지 못/.test(r.error)) continue;
    return { storeId: params.get("storeId"), ...r };
  }
  return { storeId: null, pages: 0, total: null, error: "알 수 없는 오류" };
}
