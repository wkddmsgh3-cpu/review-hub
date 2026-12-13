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
  `);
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

export function log(kind: string, level: "info" | "warn" | "error", message: string) {
  db().prepare("INSERT INTO logs (at, kind, level, message) VALUES (?,?,?,?)").run(nowIso(), kind, level, message);
  db().prepare("DELETE FROM logs WHERE id < (SELECT MAX(id) - 500 FROM logs)").run();
  console[level === "error" ? "error" : "log"](`[${kind}] ${message}`);
}
