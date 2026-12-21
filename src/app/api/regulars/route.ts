import { NextResponse, connection } from "next/server";
import QRCode from "qrcode";
import { db, todayKst } from "@/lib/db";
import { fail } from "@/lib/http";
import { originOf } from "@/lib/origin";
import {
  birthdayDue,
  couponStatus,
  inSendWindow,
  kstDatePlus,
  maskPhone,
  messageFor,
  publicBaseUrl,
  redeem,
  rules,
  runRevisitCoupons,
  type Coupon,
  type CouponRule,
  type Customer,
} from "@/lib/regulars";
import { getSettings, saveSettings } from "@/lib/settings";
import { sendBrandMessages, solapiReady } from "@/lib/solapi";

const mask = (v: string) => (v ? "••••••" + v.slice(-4) : "");
const count = (sql: string, ...p: unknown[]) => (db().prepare(sql).get(...p) as { c: number }).c;

export async function GET(req: Request) {
  await connection();
  const origin = originOf(req);
  const s = getSettings();
  // 손님에게 보내는 쿠폰 링크에 쓸 주소. 사장님이 접속한 주소를 기억해둬요
  if (!process.env.PUBLIC_URL && s.appUrl !== origin && !/localhost|127\.0\.0\.1/.test(origin)) saveSettings({ appUrl: origin });
  const base = publicBaseUrl() || origin;
  const joinUrl = `${base}/join`;
  const since30 = new Date(Date.now() - 30 * 86400_000).toISOString();
  const today = todayKst();

  const customers = (
    db()
      .prepare(
        `SELECT c.*, (SELECT COUNT(*) FROM coupons k WHERE k.customer_id = c.id AND k.used_at IS NULL AND k.expires_at >= ?) open_coupons
         FROM customers c ORDER BY c.last_visit DESC LIMIT 300`,
      )
      .all(today) as (Customer & { open_coupons: number })[]
  ).map((c) => ({
    id: c.id,
    nickname: c.nickname,
    phone: maskPhone(c.phone),
    visits: c.visit_count,
    lastVisit: c.last_visit_date,
    firstVisit: c.first_visit,
    friend: !!c.channel_friend,
    consent: !!c.marketing_consent,
    openCoupons: c.open_coupons,
    birthday: c.birthday ? `${Number(c.birthday.slice(0, 2))}/${Number(c.birthday.slice(2))}${c.birthday_type === "LUNAR" ? "(음력)" : ""}` : "",
  }));

  const recent = (
    db()
      .prepare("SELECT k.*, c.nickname FROM coupons k JOIN customers c ON c.id = k.customer_id ORDER BY k.issued_at DESC LIMIT 60")
      .all() as (Coupon & { nickname: string })[]
  ).map((k) => ({ ...k, status: couponStatus(k) }));

  const upcoming = rules()
    .filter((r) => r.kind !== "welcome" && r.enabled)
    .map((r) => ({
      kind: r.kind,
      days: r.days,
      title: r.title,
      due: r.kind === "birthday" ? birthdayDue(r).length : count(
        `SELECT COUNT(*) c FROM customers c WHERE c.marketing_consent = 1 AND c.phone IS NOT NULL
           AND c.last_visit_date <= ? AND c.last_visit_date >= ?
           AND NOT EXISTS (SELECT 1 FROM coupons k WHERE k.customer_id = c.id AND k.rule_id = ? AND k.cycle = c.last_visit_date)`,
        kstDatePlus(-r.days),
        kstDatePlus(-r.days - 3),
        r.id,
      ),
    }));

  return NextResponse.json({
    joinUrl,
    qrSvg: await QRCode.toString(joinUrl, { type: "svg", margin: 1, errorCorrectionLevel: "M" }),
    storeName: s.storeName,
    stats: {
      members: count("SELECT COUNT(*) c FROM customers"),
      consent: count("SELECT COUNT(*) c FROM customers WHERE marketing_consent = 1"),
      friends: count("SELECT COUNT(*) c FROM customers WHERE channel_friend = 1"),
      todayVisits: count("SELECT COUNT(*) c FROM visits WHERE date = ?", today),
      visits30: count("SELECT COUNT(*) c FROM visits WHERE at >= ?", since30),
      revisitors: count("SELECT COUNT(*) c FROM customers WHERE visit_count >= 2"),
      issued30: count("SELECT COUNT(*) c FROM coupons WHERE issued_at >= ?", since30),
      used30: count("SELECT COUNT(*) c FROM coupons WHERE issued_at >= ? AND used_at IS NOT NULL", since30),
      sent30: count("SELECT COUNT(*) c FROM coupons WHERE issued_at >= ? AND send_status = 'sent'", since30),
    },
    customers,
    recent,
    rules: rules(),
    upcoming,
    sendWindow: inSendWindow(),
    setup: {
      kakaoRestKey: !!s.kakaoRestKey,
      kakaoChannelId: s.kakaoChannelId,
      couponPin: s.couponPin ? "••••" : "",
      solapiApiKey: s.solapiApiKey,
      solapiApiSecret: mask(s.solapiApiSecret),
      solapiPfId: s.solapiPfId,
      solapiFrom: s.solapiFrom,
      regularsAutoSend: s.regularsAutoSend,
      kakaoScopeChannel: s.kakaoScopeChannel,
      kakaoScopePhone: s.kakaoScopePhone,
      kakaoScopeBirthday: s.kakaoScopeBirthday,
      privacyOwner: s.privacyOwner,
      privacyContact: s.privacyContact,
      privacyHosting: s.privacyHosting,
      solapiReady: solapiReady(),
      callbackUrl: `${origin}/api/join/callback`,
      origin,
    },
  });
}

const SETTING_KEYS = ["kakaoChannelId", "couponPin", "solapiApiKey", "solapiApiSecret", "solapiPfId", "solapiFrom", "regularsAutoSend", "privacyOwner", "privacyContact", "privacyHosting", "kakaoScopeChannel", "kakaoScopePhone", "kakaoScopeBirthday"];

export async function POST(req: Request) {
  const body = (await req.json()) as Record<string, unknown>;
  try {
    switch (body.action) {
      case "save-settings": {
        const patch: Record<string, string> = {};
        for (const k of SETTING_KEYS) {
          const v = (body.patch as Record<string, unknown>)?.[k];
          if (typeof v !== "string" || v.startsWith("••••")) continue;
          patch[k] = v.trim();
        }
        if (patch.kakaoChannelId) {
          // 채널 주소를 통째로 붙여넣어도 프로필 ID만 남김 (https://pf.kakao.com/_abcd → _abcd)
          patch.kakaoChannelId = patch.kakaoChannelId.replace(/^https?:\/\/pf\.kakao\.com\//, "").split(/[/?#]/)[0];
        }
        if (patch.couponPin !== undefined && patch.couponPin && !/^\d{4,8}$/.test(patch.couponPin)) throw new Error("PIN은 숫자 4~8자리로 해주세요");
        saveSettings(patch);
        return NextResponse.json({ ok: true });
      }
      case "save-rules": {
        const list = body.rules as Partial<CouponRule>[];
        if (!Array.isArray(list)) throw new Error("규칙 형식이 잘못됐어요");
        const d = db();
        d.transaction(() => {
          const keep = new Set<number>();
          for (const r of list) {
            const title = String(r.title ?? "").trim();
            if (!title) throw new Error("쿠폰 이름을 입력해주세요");
            const kind = r.kind === "welcome" ? "welcome" : r.kind === "birthday" ? "birthday" : "revisit";
            const days = kind === "birthday" ? Math.max(0, Math.min(30, Number(r.days) || 0)) : Math.max(kind === "welcome" ? 0 : 1, Math.min(365, Number(r.days) || 0));
            const valid = Math.max(1, Math.min(365, Number(r.valid_days) || 14));
            const msg = String(r.message ?? "").slice(0, 600);
            const en = r.enabled ? 1 : 0;
            if (r.id) {
              d.prepare("UPDATE coupon_rules SET kind=?, days=?, title=?, message=?, valid_days=?, enabled=? WHERE id=?").run(kind, days, title, msg, valid, en, r.id);
              keep.add(r.id);
            } else {
              const ins = d.prepare("INSERT INTO coupon_rules (kind, days, title, message, valid_days, enabled) VALUES (?,?,?,?,?,?)").run(kind, days, title, msg, valid, en);
              keep.add(Number(ins.lastInsertRowid));
            }
          }
          for (const r of rules()) if (!keep.has(r.id)) d.prepare("DELETE FROM coupon_rules WHERE id = ?").run(r.id);
        })();
        return NextResponse.json({ ok: true, rules: rules() });
      }
      case "redeem": {
        const c = redeem(String(body.code ?? "").trim(), { owner: true });
        return NextResponse.json({ ok: true, title: c.title });
      }
      case "test-send": {
        const phone = String(body.phone ?? "").replace(/\D/g, "");
        if (!/^01\d{8,9}$/.test(phone)) throw new Error("휴대폰 번호를 확인해주세요 (예: 01012345678)");
        const rule = rules().find((r) => r.kind === "revisit") ?? ({ message: "" } as CouponRule);
        const fake = { nickname: "테스트" } as Customer;
        const coupon = { title: rule.title || "테스트 쿠폰", expires_at: kstDatePlus(13), code: "TEST" } as Coupon;
        const failed = await sendBrandMessages([
          { to: phone, text: messageFor(rule, fake, coupon), buttonName: "쿠폰 보기", buttonUrl: `${publicBaseUrl() || originOf(req)}/join` },
        ]);
        if (failed.size) throw new Error(`발송 실패: ${[...failed.values()][0]}`);
        return NextResponse.json({ ok: true });
      }
      case "run-now":
        return NextResponse.json(await runRevisitCoupons({ manual: true }));
      case "delete-customer":
        db().prepare("DELETE FROM customers WHERE id = ?").run(Number(body.id));
        return NextResponse.json({ ok: true });
      default:
        throw new Error("알 수 없는 요청이에요");
    }
  } catch (e) {
    return fail(e);
  }
}
