import type { PlatformId } from "./registry";

/**
 * 원격 브라우저가 갈 수 있는 주소 정책.
 *  - 페이지 이동(메인 화면)은 HTTPS + 플랫폼별 허용 도메인만
 *  - 모든 요청(이미지·스크립트 포함)은 내부망·로컬 주소 금지
 */
export const ALLOWED_HOSTS: Record<PlatformId, string[]> = {
  naver: ["naver.com"],
  baemin: ["baemin.com", "baemin.co.kr", "woowahan.com"],
  yogiyo: ["yogiyo.co.kr"],
  coupangeats: ["coupangeats.com", "coupang.com"],
  ddangyo: ["ddangyo.com"],
};

function hostMatches(host: string, domains: string[]) {
  host = host.toLowerCase().replace(/\.$/, "");
  return domains.some((d) => host === d || host.endsWith("." + d));
}

/** 내부망·로컬·메타데이터 주소 (이름 기준). DNS 재바인딩까지는 막지 못해요 → 메인 이동은 허용 도메인만이라 영향 적음 */
export function isPrivateHost(hostname: string) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h === "metadata.google.internal") return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return (
      a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224
    );
  }
  if (/^\d+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) return true; // 숫자 하나로 쓴 IP
  if (h.includes(":")) {
    return h === "::" || h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80") || h.startsWith("::ffff:");
  }
  return false;
}

export type UrlCheck = { ok: true; url: URL } | { ok: false; reason: string };

/** 메인 화면 이동·리뷰 페이지 저장에 쓰는 검사 */
export function checkNavigation(id: PlatformId, raw: string): UrlCheck {
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { ok: false, reason: "주소 형식이 올바르지 않아요" };
  }
  if (u.protocol !== "https:") return { ok: false, reason: "https 주소만 열 수 있어요" };
  if (u.username || u.password) return { ok: false, reason: "허용되지 않은 주소예요" };
  if (isPrivateHost(u.hostname)) return { ok: false, reason: "내부망 주소는 열 수 없어요" };
  if (!hostMatches(u.hostname, ALLOWED_HOSTS[id])) return { ok: false, reason: `이 플랫폼에서 허용되지 않은 주소예요 (${u.hostname})` };
  return { ok: true, url: u };
}

/** 브라우저 안의 모든 요청에 쓰는 검사 (이미지·스크립트 등 외부 CDN은 허용, 내부망만 차단) */
export function isRequestAllowed(raw: string) {
  try {
    const u = new URL(raw);
    if (u.protocol === "data:" || u.protocol === "blob:" || u.protocol === "about:") return true;
    if (u.protocol !== "https:" && u.protocol !== "http:" && u.protocol !== "wss:" && u.protocol !== "ws:") return false;
    return !isPrivateHost(u.hostname);
  } catch {
    return false;
  }
}

const SENSITIVE_PARAM = /token|auth|session|code|key|secret|sig|pass|pw|ticket|state|nonce|otp|cert/i;

/** 화면·로그에 보여줄 주소: 쿼리·해시를 지워요 */
export function displayUrl(raw: string | null | undefined) {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    // 브라우저 오류 화면(chrome-error://)이나 빈 화면은 보여주지 않아요
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return `${u.origin}${u.pathname}`;
  } catch {
    return null;
  }
}

/** 저장용 주소: 민감해 보이는 파라미터와 해시만 빼요 (가게 번호 같은 값은 남김) */
export function storableUrl(raw: string) {
  const u = new URL(raw);
  for (const k of [...u.searchParams.keys()]) if (SENSITIVE_PARAM.test(k)) u.searchParams.delete(k);
  u.hash = "";
  return u.toString();
}

/** 오류 문구에서 주소의 쿼리, 쿠키·토큰처럼 보이는 긴 값, 내부 경로를 지워요 */
export function safeMessage(e: unknown) {
  let s = e instanceof Error ? e.message : String(e);
  s = s.split("\n")[0];
  s = s.replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/g, "$1");
  s = s.replace(/\b(?:[A-Za-z0-9_-]{32,}|[A-Za-z0-9+/]{40,}={0,2})\b/g, "***");
  s = s.replace(/(cookie|token|password|passwd|secret|authorization)\s*[:=]\s*\S+/gi, "$1=***");
  return s.slice(0, 300);
}
