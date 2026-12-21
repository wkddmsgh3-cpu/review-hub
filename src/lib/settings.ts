import { db } from "./db";

export type Settings = {
  storeName: string;
  naverPlaceId: string;
  naverX: string; // 경도
  naverY: string; // 위도
  naverAddress: string;
  naverListType: string; // restaurant | cafe | place ...
  rankCheckTime: string; // "09:00"
  reviewSyncMinutes: string; // "30"
  telegramBotToken: string;
  kakaoRestKey: string;
  kakaoClientSecret: string;
  kakaoAccessToken: string;
  kakaoAccessExpires: string;
  kakaoRefreshToken: string;
  kakaoConnectedAt: string;
  appUrl: string; // 카카오 메시지 버튼이 열 주소
  telegramChatId: string;
  browserChannel: string; // chrome | msedge
  templates: string; // JSON string[]
  // 단골 관리
  kakaoChannelId: string; // 카카오톡 채널 프로필 ID (예: _ZeUTxl)
  couponPin: string; // 직원이 쿠폰을 사용 처리할 때 넣는 매장 PIN
  solapiApiKey: string;
  solapiApiSecret: string;
  solapiPfId: string; // 솔라피에 연동한 카카오 채널의 pfId
  solapiFrom: string; // 솔라피에 등록한 발신번호 (선택)
  regularsAutoSend: string; // "1" 이면 재방문 쿠폰 자동 발송
  kakaoScopeChannel: string; // "1": 동의항목 '카카오톡 채널 추가 상태' 켬 (채널 연결 승인 후)
  kakaoScopePhone: string; // "1": 동의항목 '카카오계정(전화번호)' 켬 (심사 승인 후)
  kakaoScopeBirthday: string; // "1": 동의항목 '생일' 켬 (심사 승인 후)
  privacyOwner: string; // 개인정보 보호책임자 (개인정보처리방침에 표시)
  privacyContact: string; // 보호책임자 연락처 (전화 또는 이메일)
  privacyHosting: string; // 서버 업체 (예: 네이버클라우드) - 처리위탁에 표시
  [k: `reviewUrl_${string}`]: string;
};

const DEFAULTS: Settings = {
  storeName: "",
  naverPlaceId: "",
  naverX: "",
  naverY: "",
  naverAddress: "",
  naverListType: "restaurant",
  rankCheckTime: "09:00",
  reviewSyncMinutes: "30",
  telegramBotToken: "",
  kakaoRestKey: "",
  kakaoClientSecret: "",
  kakaoAccessToken: "",
  kakaoAccessExpires: "",
  kakaoRefreshToken: "",
  kakaoConnectedAt: "",
  appUrl: "",
  telegramChatId: "",
  kakaoChannelId: "",
  couponPin: "",
  solapiApiKey: "",
  solapiApiSecret: "",
  solapiPfId: "",
  solapiFrom: "",
  regularsAutoSend: "",
  kakaoScopeChannel: "",
  kakaoScopePhone: "",
  kakaoScopeBirthday: "",
  privacyOwner: "",
  privacyContact: "",
  privacyHosting: "",
  browserChannel: process.platform === "win32" ? "msedge" : "chrome",
  templates: JSON.stringify([
    "{닉네임}님, 소중한 리뷰 감사합니다! 맛있게 드셨다니 정말 기쁩니다. 다음에도 정성껏 준비하겠습니다 😊",
    "{닉네임}님, 불편을 드려 정말 죄송합니다. 말씀해주신 부분 꼭 개선하겠습니다. 다음에는 더 만족스러운 음식으로 보답드리겠습니다.",
  ]),
};

export function getSettings(): Settings {
  const rows = db().prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
  const s: Record<string, string> = { ...DEFAULTS };
  for (const r of rows) s[r.key] = r.value;
  return s as Settings;
}

export function saveSettings(patch: Record<string, string>) {
  const stmt = db().prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  );
  const tx = db().transaction((p: Record<string, string>) => {
    for (const [k, v] of Object.entries(p)) stmt.run(k, String(v ?? ""));
  });
  tx(patch);
}

/** 화면에 내려줄 때 비밀값은 가림 */
const mask = (v: string) => (v ? "••••••" + v.slice(-4) : "");

export function publicSettings() {
  const s = getSettings();
  const { kakaoAccessToken: _a, kakaoRefreshToken: _r, kakaoAccessExpires: _e, ...rest } = s;
  void _a; void _r; void _e;
  return {
    ...rest,
    telegramBotToken: mask(s.telegramBotToken),
    kakaoClientSecret: mask(s.kakaoClientSecret),
    solapiApiSecret: mask(s.solapiApiSecret),
    couponPin: s.couponPin ? "••••" : "",
    kakaoConnected: s.kakaoRefreshToken ? "1" : "",
  };
}
