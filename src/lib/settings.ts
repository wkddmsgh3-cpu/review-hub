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
  telegramChatId: string;
  browserChannel: string; // chrome | msedge
  templates: string; // JSON string[]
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
  telegramChatId: "",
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
export function publicSettings() {
  const s = getSettings();
  return { ...s, telegramBotToken: s.telegramBotToken ? "••••••" + s.telegramBotToken.slice(-4) : "" };
}
