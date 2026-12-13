import { log } from "./db";
import { getSettings } from "./settings";

/** 텔레그램으로 메시지 보내기 (설정에 봇 토큰/채팅 ID가 있을 때만) */
export async function notify(text: string) {
  const s = getSettings();
  if (!s.telegramBotToken || !s.telegramChatId) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${s.telegramBotToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: s.telegramChatId, text }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return true;
  } catch (e) {
    log("notify", "error", `텔레그램 전송 실패: ${(e as Error).message}`);
    return false;
  }
}
