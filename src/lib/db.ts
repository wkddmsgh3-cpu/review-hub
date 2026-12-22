import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

const g = globalThis as unknown as { __db?: Database.Database };

function open() {
  const db = new Database(path.join(DATA_DIR, "app.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.pragma("synchronous = NORMAL");
  db.pragma("cache_size = -8000");
  db.pragma("temp_store = MEMORY");
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY,
      platform TEXT NOT NULL,
      ext_id TEXT NOT NULL,
      author TEXT,
      rating REAL,
      content TEXT,
      menu TEXT,
      created_at TEXT,
      reply TEXT,
      reply_at TEXT,
      draft TEXT,
      reply_status TEXT NOT NULL DEFAULT 'none',
      reply_error TEXT,
      demo INTEGER NOT NULL DEFAULT 0,
      fetched_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reviews_created ON reviews(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reviews_platform_status ON reviews(platform, reply_status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reviews_status_fetched ON reviews(reply_status, fetched_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reviews_demo ON reviews(demo);
    CREATE TABLE IF NOT EXISTS keywords (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      keyword TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rank_checks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      keyword_id INTEGER NOT NULL REFERENCES keywords(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      checked_at TEXT NOT NULL,
      rank INTEGER,
      total INTEGER,
      top TEXT,
      error TEXT,
      UNIQUE(keyword_id, date)
    );
    CREATE TABLE IF NOT EXISTS logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at TEXT NOT NULL,
      kind TEXT NOT NULL,
      level TEXT NOT NULL,
      message TEXT NOT NULL
    );

    -- 단골 관리: QR 체크인(카카오 로그인)으로 들어온 손님
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kakao_id TEXT NOT NULL UNIQUE,
      nickname TEXT,
      phone TEXT,
      channel_friend INTEGER NOT NULL DEFAULT 0,
      marketing_consent INTEGER NOT NULL DEFAULT 0,
      consent_at TEXT,
      token TEXT NOT NULL UNIQUE,
      visit_count INTEGER NOT NULL DEFAULT 0,
      first_visit TEXT,
      last_visit TEXT,
      last_visit_date TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS visits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      at TEXT NOT NULL,
      UNIQUE(customer_id, date)
    );
    CREATE TABLE IF NOT EXISTS coupon_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,              -- welcome: 첫 참여 즉시 / revisit: 마지막 방문 N일 뒤 자동 발송
      days INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT '',
      valid_days INTEGER NOT NULL DEFAULT 14,
      enabled INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS coupons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      rule_id INTEGER REFERENCES coupon_rules(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      cycle TEXT NOT NULL,             -- 같은 규칙으로 두 번 주지 않기 위한 키 (재방문 쿠폰은 마지막 방문일)
      issued_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      send_status TEXT NOT NULL DEFAULT 'none', -- none(화면에서 받음) | sent | failed | skipped
      send_error TEXT,
      sent_at TEXT,
      UNIQUE(customer_id, rule_id, cycle)
    );
    CREATE INDEX IF NOT EXISTS idx_coupons_issued ON coupons(issued_at DESC);
  `);
  if (!(db.prepare("SELECT COUNT(*) c FROM coupon_rules").get() as { c: number }).c) {
    const add = db.prepare("INSERT INTO coupon_rules (kind, days, title, message, valid_days) VALUES (?,?,?,?,?)");
    add.run("welcome", 0, "첫 방문 감사 쿠폰 (음료 1잔 무료)", "", 30);
    add.run("revisit", 14, "다시 오시면 1,000원 할인", "{이름}님, {가게}입니다 😊\n지난번 방문 감사했어요. 다시 오시면 쓸 수 있는 쿠폰을 드려요!", 14);
    add.run("revisit", 28, "오랜만이에요! 2,000원 할인", "{이름}님, {가게}가 보고 싶어요!\n한 달 만에 오시는 분께 드리는 쿠폰이에요.", 14);
  }
  db.pragma("foreign_keys = ON");
  return db;
}

export function db() {
  if (!g.__db) g.__db = open();
  return g.__db;
}

export function nowIso() {
  return new Date().toISOString();
}

/** 한국 날짜 (YYYY-MM-DD) */
export function todayKst(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(d);
}

let logCount = 0;
export function log(kind: string, level: "info" | "warn" | "error", message: string) {
  db().prepare("INSERT INTO logs (at, kind, level, message) VALUES (?,?,?,?)").run(nowIso(), kind, level, message);
  // 오래된 로그 정리는 매번 하지 않고 100건마다 한 번만 해요
  if (++logCount % 100 === 0) db().prepare("DELETE FROM logs WHERE id < (SELECT MAX(id) - 500 FROM logs)").run();
  console[level === "error" ? "error" : "log"](`[${kind}] ${message}`);
}
