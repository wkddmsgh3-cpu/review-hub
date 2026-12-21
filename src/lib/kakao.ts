import { log, nowIso } from "./db";
import { getSettings, saveSettings } from "./settings";

/**
 * 카카오톡 '나에게 보내기' (무료). 내 카카오톡 '나와의 채팅'으로 메시지가 와요.
 * 필요한 것: developers.kakao.com 에서 만든 앱의 REST API 키, 카카오 로그인 활성화,
 * Redirect URI 등록, 동의항목 '카카오톡 메시지 전송(talk_message)' 설정.
 */
const AUTH = "https://kauth.kakao.com";
const API = "https://kapi.kakao.com";
const TEXT_LIMIT = 200; // 카카오 텍스트 메시지 최대 길이

export function kakaoAuthorizeUrl(redirectUri: string) {
  const s = getSettings();
  if (!s.kakaoRestKey) throw new Error("설정에서 카카오 REST API 키를 먼저 저장해주세요");
  const p = new URLSearchParams({
    client_id: s.kakaoRestKey,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "talk_message",
  });
  return `${AUTH}/oauth/authorize?${p}`;
}

type TokenResp = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  error?: string;
  error_description?: string;
};

async function tokenRequest(params: Record<string, string>) {
  const s = getSettings();
  const body = new URLSearchParams({ client_id: s.kakaoRestKey, ...params });
  if (s.kakaoClientSecret) body.set("client_secret", s.kakaoClientSecret);
  const res = await fetch(`${AUTH}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
    body,
  });
  const data = (await res.json()) as TokenResp;
  if (!res.ok || !data.access_token) throw new Error(`카카오 인증 실패: ${data.error_description || data.error || res.status}`);
  const patch: Record<string, string> = {
    kakaoAccessToken: data.access_token,
    kakaoAccessExpires: String(Date.now() + (data.expires_in - 60) * 1000),
  };
  if (data.refresh_token) patch.kakaoRefreshToken = data.refresh_token;
  saveSettings(patch);
}

export async function kakaoExchangeCode(code: string, redirectUri: string) {
  await tokenRequest({ grant_type: "authorization_code", redirect_uri: redirectUri, code });
  saveSettings({ kakaoConnectedAt: nowIso() });
}

async function accessToken() {
  const s = getSettings();
  if (!s.kakaoRefreshToken) return null;
  if (s.kakaoAccessToken && Number(s.kakaoAccessExpires) > Date.now()) return s.kakaoAccessToken;
  await tokenRequest({ grant_type: "refresh_token", refresh_token: s.kakaoRefreshToken });
  return getSettings().kakaoAccessToken;
}

/** 200자 제한에 맞춰 줄 단위로 나눔 */
function chunks(text: string) {
  const out: string[] = [];
  let cur = "";
  for (const line of text.split("\n")) {
    const l = line.length > TEXT_LIMIT ? line.slice(0, TEXT_LIMIT - 1) + "…" : line;
    if ((cur ? cur.length + 1 : 0) + l.length > TEXT_LIMIT) {
      out.push(cur);
      cur = l;
    } else cur = cur ? `${cur}\n${l}` : l;
  }
  if (cur) out.push(cur);
  return out;
}

export async function sendKakao(text: string) {
  const token = await accessToken();
  if (!token) return false;
  const url = getSettings().appUrl || "https://www.kakao.com";
  for (const part of chunks(text)) {
    const template = {
      object_type: "text",
      text: part,
      link: { web_url: url, mobile_web_url: url },
      button_title: "리뷰허브 열기",
    };
    const res = await fetch(`${API}/v2/api/talk/memo/default/send`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
      },
      body: new URLSearchParams({ template_object: JSON.stringify(template) }),
    });
    if (!res.ok) {
      const err = await res.text();
      log("notify", "error", `카카오톡 전송 실패 (${res.status}): ${err.slice(0, 200)}`);
      throw new Error(`카카오톡 전송 실패 (${res.status}). 동의항목 '카카오톡 메시지 전송'이 켜져 있는지 확인해주세요`);
    }
  }
  return true;
}

/* ───────── 손님용 카카오 로그인 (단골 QR 체크인) ─────────
 * 사장님 알림용 토큰과 따로 써요. 손님 토큰은 정보만 받고 저장하지 않아요.
 * 카카오 개발자 콘솔에서 필요한 것: 비즈 앱 전환, 카카오톡 채널 연결(대표 채널 설정),
 * 동의항목 닉네임·전화번호·카카오톡 채널 추가 상태(plusfriends) 설정.
 * 대표 채널이 설정돼 있으면 동의 화면에 '채널 추가' 항목이 같이 나와요.
 */
/** 카카오 콘솔에서 켠 동의항목만 요청해요. 켜지 않은 항목을 요청하면 로그인이 오류(KOE205)로 멈춰요 */
export function joinScopes() {
  const s = getSettings();
  const list = ["profile_nickname"];
  if (s.kakaoScopeChannel === "1") list.push("plusfriends");
  if (s.kakaoScopePhone === "1") list.push("phone_number");
  if (s.kakaoScopeBirthday === "1") list.push("birthday");
  return list.join(",");
}

export function joinAuthorizeUrl(redirectUri: string, state: string) {
  const s = getSettings();
  if (!s.kakaoRestKey) throw new Error("가게 설정이 아직 끝나지 않았어요 (카카오 REST API 키 없음)");
  const p = new URLSearchParams({
    client_id: s.kakaoRestKey,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: joinScopes(),
    state,
  });
  return `${AUTH}/oauth/authorize?${p}`;
}

export type JoinProfile = {
  kakaoId: string;
  nickname: string;
  phone: string | null;
  channelFriend: boolean | null;
  birthday: string | null; // MMDD
  birthdayType: "SOLAR" | "LUNAR" | null;
};

/** "+82 10-1234-5678" → "01012345678" */
function koreanPhone(v?: string) {
  if (!v) return null;
  const d = v.replace(/[^\d+]/g, "");
  if (d.startsWith("+82")) return "0" + d.slice(3);
  return d.replace(/\D/g, "") || null;
}

export async function joinProfileFromCode(code: string, redirectUri: string): Promise<JoinProfile> {
  const s = getSettings();
  const body = new URLSearchParams({ grant_type: "authorization_code", client_id: s.kakaoRestKey, redirect_uri: redirectUri, code });
  if (s.kakaoClientSecret) body.set("client_secret", s.kakaoClientSecret);
  const tr = await fetch(`${AUTH}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
    body,
  });
  const tok = (await tr.json()) as TokenResp;
  if (!tr.ok || !tok.access_token) throw new Error(`카카오 로그인 실패: ${tok.error_description || tok.error || tr.status}`);
  const auth = { Authorization: `Bearer ${tok.access_token}` };

  const mr = await fetch(`${API}/v2/user/me`, { headers: auth });
  const me = (await mr.json()) as {
    id?: number;
    kakao_account?: { profile?: { nickname?: string }; phone_number?: string; birthday?: string; birthday_type?: string };
  };
  if (!mr.ok || !me.id) throw new Error(`카카오 사용자 정보를 받지 못했어요 (${mr.status})`);

  let channelFriend: boolean | null = null;
  if (s.kakaoChannelId && s.kakaoScopeChannel === "1") {
    const cr = await fetch(
      `${API}/v2/api/talk/channels?channel_ids=${encodeURIComponent(s.kakaoChannelId)}&channel_id_type=channel_public_id`,
      { headers: auth },
    );
    if (cr.ok) {
      const ch = (await cr.json()) as { channels?: { channel_public_id: string; relation: string }[] };
      channelFriend = (ch.channels ?? []).some((c) => c.channel_public_id === s.kakaoChannelId && c.relation === "ADDED");
    }
  }
  return {
    kakaoId: String(me.id),
    nickname: me.kakao_account?.profile?.nickname || "손님",
    phone: koreanPhone(me.kakao_account?.phone_number),
    channelFriend,
    birthday: /^\d{4}$/.test(me.kakao_account?.birthday ?? "") ? me.kakao_account!.birthday! : null,
    birthdayType: me.kakao_account?.birthday_type === "LUNAR" ? "LUNAR" : me.kakao_account?.birthday ? "SOLAR" : null,
  };
}
