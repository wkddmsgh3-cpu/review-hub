import { log } from "./db";
import { getSettings } from "./settings";
import { sendKakao } from "./kakao";

async function sendTelegram(text: string) {
  const s = getSettings();
  if (!s.telegramBotToken || !s.telegramChatId) return false;
  const res = await fetch(`https://api.telegram.org/bot${s.telegramBotToken}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: s.telegramChatId, text }),
  });
  if (!res.ok) throw new Error(`텔레그램 전송 실패 (HTTP ${res.status})`);
  return true;
}

/** 연결된 모든 알림(카카오톡, 텔레그램)으로 보내기. 하나라도 성공하면 true */
export async function notify(text: string) {
  let ok = false;
  for (const [name, fn] of [["카카오톡", sendKakao], ["텔레그램", sendTelegram]] as const) {
    try {
      ok = (await fn(text)) || ok;
    } catch (e) {
      log("notify", "error", `${name}: ${(e as Error).message}`);
    }
  }
  return ok;
}
