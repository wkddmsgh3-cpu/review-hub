import { db, log, nowIso, todayKst } from "./db";
import { getSettings } from "./settings";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type PlaceItem = {
  rank: number;
  id: string;
  name: string;
  category: string;
  address: string;
  x: string;
  y: string;
  reviewCount: number;
};

type ApolloRef = { __ref: string };
type ApolloState = Record<string, Record<string, unknown>> & { ROOT_QUERY: Record<string, unknown> };

/**
 * 네이버 플레이스(pcmap) 검색 결과를 순서대로 가져온다. 광고(adBusinesses)는 제외된 '순수 순위'.
 * 네이버는 한 번에 최대 50개를 내려준다.
 */
export async function searchPlaces(
  query: string,
  opts: { x?: string; y?: string; listType?: string } = {},
): Promise<{ items: PlaceItem[]; total: number }> {
  const listType = opts.listType || "restaurant";
  const params = new URLSearchParams({ query });
  if (opts.x && opts.y) {
    params.set("x", opts.x);
    params.set("y", opts.y);
    params.set("clientX", opts.x);
    params.set("clientY", opts.y);
  }
  const url = `https://pcmap.place.naver.com/${listType}/list?${params}`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Referer: "https://map.naver.com/", "Accept-Language": "ko-KR,ko;q=0.9" },
  });
  if (!res.ok) throw new Error(`네이버 응답 오류 (HTTP ${res.status})`);
  const html = await res.text();
  const m = html.match(/window\.__APOLLO_STATE__\s*=\s*(\{[\s\S]*?\});\s*window\./);
  if (!m) throw new Error("네이버 페이지 구조가 바뀐 것 같아요 (APOLLO_STATE 없음)");
  const state = JSON.parse(m[1]) as ApolloState;
  const root = state.ROOT_QUERY;
  const keys = Object.keys(root).filter((k) => /^placeList\(|^restaurantList\(|List\(/.test(k));
  // display 값이 가장 큰 목록을 사용 (보통 50)
  let best: { items: ApolloRef[]; total: number } | null = null;
  for (const k of keys) {
    const v = root[k] as { businesses?: { items?: ApolloRef[]; total?: number }; items?: ApolloRef[]; total?: number };
    const items = v?.businesses?.items ?? v?.items;
    const total = v?.businesses?.total ?? v?.total ?? 0;
    if (Array.isArray(items) && (!best || items.length > best.items.length)) best = { items, total };
  }
  if (!best) throw new Error("검색 결과 목록을 찾지 못했어요");
  const items = best.items.map((ref, i) => {
    const it = state[ref.__ref] ?? {};
    return {
      rank: i + 1,
      id: String(it.id ?? ""),
      name: String(it.name ?? ""),
      category: String(it.category ?? ""),
      address: String(it.roadAddress ?? it.address ?? ""),
      x: String(it.x ?? ""),
      y: String(it.y ?? ""),
      reviewCount: Number(String(it.visitorReviewCount ?? 0).replace(/,/g, "")) || 0,
    };
  });
  return { items, total: best.total };
}

function normalize(s: string) {
  return s.replace(/\s+/g, "").toLowerCase();
}

export async function checkKeyword(keywordId: number, keyword: string) {
  const s = getSettings();
  if (!s.naverPlaceId && !s.storeName) throw new Error("설정에서 내 가게를 먼저 선택해주세요");
  const date = todayKst();
  try {
    const { items, total } = await searchPlaces(keyword, { x: s.naverX, y: s.naverY, listType: s.naverListType });
    const mine = items.find((it) =>
      s.naverPlaceId ? it.id === s.naverPlaceId : normalize(it.name) === normalize(s.storeName),
    );
    const top = items.slice(0, 5).map((it) => ({ rank: it.rank, name: it.name, id: it.id }));
    db()
      .prepare(
        `INSERT INTO rank_checks (keyword_id, date, checked_at, rank, total, top, error) VALUES (?,?,?,?,?,?,NULL)
         ON CONFLICT(keyword_id, date) DO UPDATE SET checked_at=excluded.checked_at, rank=excluded.rank,
         total=excluded.total, top=excluded.top, error=NULL`,
      )
      .run(keywordId, date, nowIso(), mine?.rank ?? null, total, JSON.stringify(top));
    return { keyword, rank: mine?.rank ?? null, total };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    db()
      .prepare(
        `INSERT INTO rank_checks (keyword_id, date, checked_at, rank, total, top, error) VALUES (?,?,?,NULL,NULL,NULL,?)
         ON CONFLICT(keyword_id, date) DO UPDATE SET checked_at=excluded.checked_at, error=excluded.error`,
      )
      .run(keywordId, date, nowIso(), msg);
    throw e;
  }
}

export type RankSummary = { keyword: string; rank: number | null; prev: number | null; error?: string };

/** 모든 키워드 순위 체크. 네이버에 부담을 주지 않도록 키워드 사이에 잠깐씩 쉰다. */
export async function checkAllKeywords(): Promise<RankSummary[]> {
  const kws = db().prepare("SELECT id, keyword FROM keywords ORDER BY id").all() as { id: number; keyword: string }[];
  const out: RankSummary[] = [];
  for (const k of kws) {
    const prev = db()
      .prepare("SELECT rank FROM rank_checks WHERE keyword_id=? AND date < ? ORDER BY date DESC LIMIT 1")
      .get(k.id, todayKst()) as { rank: number | null } | undefined;
    try {
      const r = await checkKeyword(k.id, k.keyword);
      out.push({ keyword: k.keyword, rank: r.rank, prev: prev?.rank ?? null });
    } catch (e) {
      out.push({ keyword: k.keyword, rank: null, prev: prev?.rank ?? null, error: (e as Error).message });
    }
    await new Promise((r) => setTimeout(r, 1500 + Math.random() * 1500));
  }
  log("rank", "info", `키워드 ${kws.length}개 순위 체크 완료`);
  return out;
}

export function formatRankReport(rows: RankSummary[]) {
  const lines = rows.map((r) => {
    if (r.error) return `• ${r.keyword}: 확인 실패 (${r.error})`;
    const now = r.rank ? `${r.rank}위` : "50위 밖";
    let diff = "";
    if (r.rank && r.prev) {
      const d = r.prev - r.rank;
      diff = d > 0 ? ` (▲${d})` : d < 0 ? ` (▼${-d})` : " (-)";
    } else if (r.rank && !r.prev) diff = " (신규 진입)";
    else if (!r.rank && r.prev) diff = ` (어제 ${r.prev}위)`;
    return `• ${r.keyword}: ${now}${diff}`;
  });
  return `📍 오늘의 네이버 플레이스 순위 (${todayKst()})\n${lines.join("\n")}`;
}
