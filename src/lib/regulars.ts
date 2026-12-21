import crypto from "node:crypto";
import { db, log, nowIso, todayKst } from "./db";
import { getSettings } from "./settings";
import type { JoinProfile } from "./kakao";
import { sendBrandMessages, solapiReady } from "./solapi";

export type Customer = {
  id: number;
  kakao_id: string;
  nickname: string | null;
  phone: string | null;
  channel_friend: number;
  marketing_consent: number;
  consent_at: string | null;
  token: string;
  visit_count: number;
  first_visit: string | null;
  last_visit: string | null;
  last_visit_date: string | null;
  birthday: string | null; // MMDD
  birthday_type: string | null;
  created_at: string;
};

export type CouponRule = {
  id: number;
  kind: "welcome" | "revisit" | "birthday"; // birthday: 생일 N일 전 발송 (days = 며칠 전)
  days: number;
  title: string;
  message: string;
  valid_days: number;
  enabled: number;
};

export type Coupon = {
  id: number;
  code: string;
  customer_id: number;
  rule_id: number | null;
  title: string;
  cycle: string;
  issued_at: string;
  expires_at: string; // 이 날짜(한국 날짜)까지 사용 가능
  used_at: string | null;
  send_status: "none" | "pending" | "sent" | "failed" | "skipped";
  send_error: string | null;
  sent_at: string | null;
};

/** 오늘(한국)에서 n일 더한 날짜 YYYY-MM-DD */
export function kstDatePlus(n: number, from = new Date()) {
  return todayKst(new Date(from.getTime() + n * 86400_000));
}

function kstHour() {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Seoul", hour: "numeric", hour12: false }).format(new Date())) % 24;
}

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 헷갈리는 0/O, 1/I 제외
function newCode() {
  const b = crypto.randomBytes(8);
  return Array.from(b, (x) => CODE_CHARS[x % CODE_CHARS.length]).join("");
}

export function publicBaseUrl() {
  return (process.env.PUBLIC_URL || getSettings().appUrl || "").replace(/\/$/, "");
}

export function rules() {
  return db().prepare("SELECT * FROM coupon_rules ORDER BY kind DESC, days").all() as CouponRule[];
}

/** 쿠폰 발급. 같은 규칙·같은 주기로 이미 받았으면 null */
function issue(customerId: number, rule: CouponRule, cycle: string, sendStatus: Coupon["send_status"]) {
  const r = db()
    .prepare(
      `INSERT OR IGNORE INTO coupons (code, customer_id, rule_id, title, cycle, issued_at, expires_at, send_status)
       VALUES (?,?,?,?,?,?,?,?)`,
    )
    .run(newCode(), customerId, rule.id, rule.title, cycle, nowIso(), kstDatePlus(Math.max(1, rule.valid_days) - 1), sendStatus);
  if (!r.changes) return null;
  return db().prepare("SELECT * FROM coupons WHERE id = ?").get(r.lastInsertRowid) as Coupon;
}

/**
 * QR 체크인. 하루에 한 번만 방문으로 셉니다.
 * consent=true 면 혜택 메시지 수신에 동의한 것으로 기록 (체크를 안 해도 기존 동의는 그대로 둠)
 */
export function checkIn(p: JoinProfile, consent: boolean) {
  const d = db();
  const today = todayKst();
  const now = nowIso();
  return d.transaction(() => {
    let c = d.prepare("SELECT * FROM customers WHERE kakao_id = ?").get(p.kakaoId) as Customer | undefined;
    const isNew = !c;
    if (!c) {
      d.prepare(
        `INSERT INTO customers (kakao_id, nickname, phone, channel_friend, marketing_consent, consent_at, token, birthday, birthday_type, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
      ).run(p.kakaoId, p.nickname, p.phone, p.channelFriend ? 1 : 0, consent ? 1 : 0, consent ? now : null, crypto.randomBytes(18).toString("base64url"), p.birthday, p.birthdayType, now);
    } else {
      d.prepare(
        `UPDATE customers SET nickname = ?, phone = COALESCE(?, phone), channel_friend = COALESCE(?, channel_friend),
           birthday = COALESCE(?, birthday), birthday_type = COALESCE(?, birthday_type),
           marketing_consent = CASE WHEN ? THEN 1 ELSE marketing_consent END,
           consent_at = CASE WHEN ? AND marketing_consent = 0 THEN ? ELSE consent_at END
         WHERE id = ?`,
      ).run(p.nickname, p.phone, p.channelFriend == null ? null : p.channelFriend ? 1 : 0, p.birthday, p.birthdayType, consent ? 1 : 0, consent ? 1 : 0, now, c.id);
    }
    c = d.prepare("SELECT * FROM customers WHERE kakao_id = ?").get(p.kakaoId) as Customer;
    const visit = d.prepare("INSERT OR IGNORE INTO visits (customer_id, date, at) VALUES (?,?,?)").run(c.id, today, now);
    const counted = visit.changes > 0;
    if (counted) {
      d.prepare(
        "UPDATE customers SET visit_count = visit_count + 1, last_visit = ?, last_visit_date = ?, first_visit = COALESCE(first_visit, ?) WHERE id = ?",
      ).run(now, today, now, c.id);
    }
    const welcome: Coupon[] = [];
    if (isNew) {
      for (const r of rules()) if (r.kind === "welcome" && r.enabled) {
        const cp = issue(c.id, r, "first", "none");
        if (cp) welcome.push(cp);
      }
    }
    c = d.prepare("SELECT * FROM customers WHERE id = ?").get(c.id) as Customer;
    return { customer: c, isNew, counted, welcome };
  })();
}

export function customerByToken(token: string) {
  if (!token) return undefined;
  return db().prepare("SELECT * FROM customers WHERE token = ?").get(token) as Customer | undefined;
}

export function couponsOf(customerId: number) {
  return db().prepare("SELECT * FROM coupons WHERE customer_id = ? ORDER BY issued_at DESC").all(customerId) as Coupon[];
}

export function couponStatus(c: Pick<Coupon, "used_at" | "expires_at">) {
  if (c.used_at) return "used" as const;
  if (c.expires_at < todayKst()) return "expired" as const;
  return "ok" as const;
}

function fill(text: string, c: Customer, coupon: Coupon) {
  const s = getSettings();
  return text
    .replaceAll("{이름}", c.nickname || "손님")
    .replaceAll("{가게}", s.storeName || "저희 가게")
    .replaceAll("{쿠폰}", coupon.title)
    .replaceAll("{기한}", coupon.expires_at);
}

export function messageFor(rule: Pick<CouponRule, "message">, c: Customer, coupon: Coupon) {
  const body = fill(rule.message || "{이름}님, {가게}에서 쿠폰을 보내드려요!", c, coupon);
  return `${body}\n\n🎟 ${coupon.title}\n사용 기한: ${coupon.expires_at}까지\n카운터에서 아래 '쿠폰 보기'를 보여주세요.`;
}

/** 광고성 메시지는 밤 9시~아침 8시 발송 금지. 여유 있게 오전 9시~오후 8시에만 보내요 */
export function inSendWindow() {
  const h = kstHour();
  return h >= 9 && h < 20;
}

/** 이 해(또는 다음 해) 생일 날짜 YYYY-MM-DD. 2월 29일은 평년엔 2월 28일 */
function birthdayIn(year: number, mmdd: string) {
  let md = `${mmdd.slice(0, 2)}-${mmdd.slice(2)}`;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  if (md === "02-29" && !leap) md = "02-28";
  return `${year}-${md}`;
}

/**
 * 생일 쿠폰 대상: 생일 N일 전부터 생일 당일 사이에 아직 올해 생일 쿠폰을 못 받은 손님.
 * (하루 이틀 발송을 놓쳐도 생일 전까지는 보내요.) 음력 생일은 날짜가 매년 달라서 건너뛰어요.
 */
export function birthdayDue(rule: CouponRule) {
  const today = todayKst();
  const year = Number(today.slice(0, 4));
  const from = kstDatePlus(0);
  const to = kstDatePlus(Math.max(0, rule.days));
  const rows = db()
    .prepare(
      `SELECT * FROM customers WHERE marketing_consent = 1 AND phone IS NOT NULL AND phone != ''
         AND birthday IS NOT NULL AND COALESCE(birthday_type, 'SOLAR') != 'LUNAR'`,
    )
    .all() as Customer[];
  const have = db().prepare("SELECT 1 FROM coupons WHERE customer_id = ? AND rule_id = ? AND cycle = ?");
  const out: { c: Customer; cycle: string }[] = [];
  for (const c of rows) {
    for (const y of [year, year + 1]) {
      const day = birthdayIn(y, c.birthday!);
      if (day >= from && day <= to && !have.get(c.id, rule.id, String(y))) out.push({ c, cycle: String(y) });
    }
  }
  return out;
}

let running = false;

/**
 * 재방문·생일 쿠폰 자동 발송.
 * 재방문: 마지막 방문 후 N일이 지났는데 다시 오지 않은 손님에게 발송.
 * 처음 켰을 때 오래된 손님에게 한꺼번에 가지 않도록, N일째부터 3일 안에 해당하는 손님만 보내요.
 */
export async function runRevisitCoupons(opts: { manual?: boolean } = {}) {
  const s = getSettings();
  const result = { issued: 0, sent: 0, failed: 0, reason: "" };
  if (!opts.manual && s.regularsAutoSend !== "1") return { ...result, reason: "자동 발송이 꺼져 있어요" };
  if (!inSendWindow()) return { ...result, reason: "광고 메시지는 오전 9시~오후 8시에만 보내요" };
  if (!solapiReady()) return { ...result, reason: "솔라피 설정이 아직 없어요" };
  const base = publicBaseUrl();
  if (!base) return { ...result, reason: "앱 주소를 몰라요. 단골 화면을 한 번 열어주세요" };
  if (running) return { ...result, reason: "이미 보내는 중이에요" };
  running = true;
  try {
    const d = db();
    const send = async (rule: CouponRule, due: { c: Customer; cycle: string }[], label: string) => {
      const batch: { c: Customer; coupon: Coupon }[] = [];
      for (const { c, cycle } of due) {
        const coupon = issue(c.id, rule, cycle, "pending");
        if (coupon) batch.push({ c, coupon });
      }
      if (!batch.length) return;
      result.issued += batch.length;
      let failed: Map<string, string>;
      try {
        failed = await sendBrandMessages(
          batch.map(({ c, coupon }) => ({
            to: c.phone!,
            text: messageFor(rule, c, coupon),
            buttonName: "쿠폰 보기",
            buttonUrl: `${base}/coupon?c=${coupon.code}`,
          })),
        );
      } catch (e) {
        const msg = (e as Error).message;
        d.prepare(`UPDATE coupons SET send_status = 'failed', send_error = ? WHERE id IN (${batch.map(() => "?").join(",")})`).run(msg, ...batch.map((b) => b.coupon.id));
        result.failed += batch.length;
        log("regulars", "error", `${label} 발송 실패: ${msg}`);
        return;
      }
      const upd = d.prepare("UPDATE coupons SET send_status = ?, send_error = ?, sent_at = ? WHERE id = ?");
      for (const { c, coupon } of batch) {
        const err = failed.get(c.phone!.replace(/\D/g, ""));
        upd.run(err ? "failed" : "sent", err ?? null, err ? null : nowIso(), coupon.id);
        if (err) result.failed++;
        else result.sent++;
      }
      log("regulars", "info", `${label}: ${batch.length}명 중 ${batch.length - failed.size}명 접수`);
    };

    for (const rule of rules()) {
      if (!rule.enabled) continue;
      if (rule.kind === "revisit" && rule.days >= 1) {
        const due = d
          .prepare(
            `SELECT c.* FROM customers c
             WHERE c.marketing_consent = 1 AND c.phone IS NOT NULL AND c.phone != ''
               AND c.last_visit_date <= ? AND c.last_visit_date >= ?
               AND NOT EXISTS (SELECT 1 FROM coupons k WHERE k.customer_id = c.id AND k.rule_id = ? AND k.cycle = c.last_visit_date)`,
          )
          .all(kstDatePlus(-rule.days), kstDatePlus(-rule.days - 3), rule.id) as Customer[];
        await send(rule, due.map((c) => ({ c, cycle: c.last_visit_date! })), `${rule.days}일 재방문 쿠폰`);
      } else if (rule.kind === "birthday") {
        await send(rule, birthdayDue(rule), "생일 쿠폰");
      }
    }
    return result;
  } finally {
    running = false;
  }
}

/* ───── 쿠폰 사용 처리 (직원 PIN) ───── */
const tries = new Map<string, { n: number; until: number }>();

export function redeem(code: string, opts: { pin?: string; owner?: boolean }) {
  const key = code.toUpperCase();
  if (!opts.owner) {
    const t = tries.get(key);
    if (t && t.until > Date.now()) throw new Error("PIN을 여러 번 틀렸어요. 10분 뒤에 다시 해주세요");
    const pin = getSettings().couponPin;
    if (!pin) throw new Error("사장님 앱의 단골 > 쿠폰 사용 PIN을 먼저 정해주세요");
    const a = Buffer.from(String(opts.pin ?? ""));
    const b = Buffer.from(pin);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      const n = (t?.n ?? 0) + 1;
      tries.set(key, { n, until: n >= 5 ? Date.now() + 10 * 60_000 : 0 });
      throw new Error("PIN이 맞지 않아요");
    }
    tries.delete(key);
  }
  const c = db().prepare("SELECT * FROM coupons WHERE code = ?").get(key) as Coupon | undefined;
  if (!c) throw new Error("없는 쿠폰 번호예요");
  const st = couponStatus(c);
  if (st === "used") throw new Error(`이미 사용한 쿠폰이에요 (${new Date(c.used_at!).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })})`);
  if (st === "expired") throw new Error(`기한이 지난 쿠폰이에요 (${c.expires_at}까지)`);
  db().prepare("UPDATE coupons SET used_at = ? WHERE id = ? AND used_at IS NULL").run(nowIso(), c.id);
  return db().prepare("SELECT * FROM coupons WHERE id = ?").get(c.id) as Coupon;
}

/** 마지막 방문 후 2년이 지난 회원은 삭제 (개인정보처리방침의 보유 기간). 방문·쿠폰 기록도 함께 지워져요 */
export function purgeInactive() {
  const cutoff = kstDatePlus(-730);
  const r = db().prepare("DELETE FROM customers WHERE COALESCE(last_visit_date, substr(created_at, 1, 10)) < ?").run(cutoff);
  if (r.changes) log("regulars", "info", `2년 넘게 방문하지 않은 회원 ${r.changes}명 정보를 삭제했어요`);
  return r.changes;
}

export function maskPhone(p: string | null) {
  if (!p) return "";
  return p.length >= 10 ? `${p.slice(0, 3)}-****-${p.slice(-4)}` : "****";
}
