import crypto from "node:crypto";
import { getSettings } from "./settings";

/**
 * 솔라피(SOLAPI)로 카카오 브랜드 메시지(BMS_FREE, 텍스트형) 보내기.
 * 브랜드 메시지는 예전 '친구톡'을 대신하는 광고성 메시지로, 우리 카카오톡 채널을 친구 추가한 손님에게만 가요.
 * (요청 형식은 솔라피 공식 SDK solapi@6 의 send() 와 같아요: POST /messages/v4/send-many/fast)
 */
const BASE = "https://api.solapi.com";

function authHeader(apiKey: string, apiSecret: string) {
  const date = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const salt = crypto.randomBytes(16).toString("hex");
  const signature = crypto.createHmac("sha256", apiSecret).update(date + salt).digest("hex");
  return `HMAC-SHA256 apiKey=${apiKey}, date=${date}, salt=${salt}, signature=${signature}`;
}

export function solapiReady() {
  const s = getSettings();
  return Boolean(s.solapiApiKey && s.solapiApiSecret && s.solapiPfId);
}

export type BrandMessage = { to: string; text: string; buttonName: string; buttonUrl: string };

type FailedItem = { to: string; statusCode: string; statusMessage: string };
type SendResp = {
  groupInfo?: { count?: { total?: number; registeredFailed?: number } };
  failedMessageList?: FailedItem[];
  errorCode?: string;
  errorMessage?: string;
};

/** 여러 명에게 한 번에 보내요. 접수에 실패한 번호와 이유를 돌려줘요 (접수 성공 = 실패 목록에 없음) */
export async function sendBrandMessages(list: BrandMessage[]) {
  const s = getSettings();
  if (!solapiReady()) throw new Error("단골 > 메시지 발송 설정에서 솔라피 API 키와 채널(pfId)을 먼저 저장해주세요");
  const messages = list.map((m) => ({
    to: m.to.replace(/\D/g, ""),
    ...(s.solapiFrom ? { from: s.solapiFrom.replace(/\D/g, "") } : {}),
    type: "BMS_FREE",
    text: m.text,
    kakaoOptions: {
      pfId: s.solapiPfId,
      disableSms: true, // 카카오톡이 안 가면 문자로 대신 보내지 않음 (광고 문자는 규정이 더 까다로워요)
      bms: {
        targeting: "I", // I: 우리 채널 친구에게만. M/N은 카카오 승인 채널만 가능
        chatBubbleType: "TEXT",
        buttons: [{ linkType: "WL", name: m.buttonName, linkMobile: m.buttonUrl, linkPc: m.buttonUrl }],
      },
    },
  }));
  const res = await fetch(`${BASE}/messages/v4/send-many/fast`, {
    method: "POST",
    headers: { Authorization: authHeader(s.solapiApiKey, s.solapiApiSecret), "Content-Type": "application/json" },
    body: JSON.stringify({ messages }),
  });
  const data = (await res.json().catch(() => ({}))) as SendResp;
  if (!res.ok) throw new Error(`솔라피 오류 (${res.status}): ${data.errorMessage || data.errorCode || "알 수 없음"}`);
  const failed = new Map<string, string>();
  for (const f of data.failedMessageList ?? []) failed.set(f.to, `${f.statusMessage} (${f.statusCode})`);
  return failed;
}
