/**
 * 백그라운드 작업 (npm start 하면 웹 화면과 함께 실행돼요)
 *  - 매일 정해진 시간: 네이버 키워드 순위 체크 → 텔레그램으로 리포트
 *  - N분마다: 연결된 배달앱/네이버 리뷰 가져오기 → 새 리뷰가 있으면 알림
 *  - 15분마다 (오전 9시~오후 8시): 단골 재방문 쿠폰 자동 발송
 *  - 매일 새벽 4시: 2년 넘게 방문하지 않은 단골 회원 정보 삭제
 */
import cron, { type ScheduledTask } from "node-cron";
import { db, log } from "./lib/db";
import { getSettings } from "./lib/settings";
import { checkAllKeywords, formatRankReport } from "./lib/naver-rank";
import { notify } from "./lib/notify";
import { PLATFORMS, platform } from "./lib/platforms/registry";
import { BrowserBusyError, syncPlatform } from "./lib/platforms/sync";
import { purgeInactive, runRevisitCoupons } from "./lib/regulars";

let rankTask: ScheduledTask | null = null;
let syncTask: ScheduledTask | null = null;
let lastConfig = "";
let syncing = false;
let retryTimer: NodeJS.Timeout | null = null;

async function runRanks() {
  const rows = await checkAllKeywords();
  if (rows.length) await notify(formatRankReport(rows));
}

async function runSync() {
  if (syncing) return;
  syncing = true;
  let busy = false;
  try {
    const s = getSettings() as Record<string, string>;
    const newOnes: string[] = [];
    for (const p of PLATFORMS) {
      if (!s[`reviewUrl_${p.id}`]) continue;
      try {
        const r = await syncPlatform(p.id);
        if (r.added > 0) newOnes.push(`${p.short} ${r.added}개`);
      } catch (e) {
        // 로그인 창이 열려 있으면 수집을 미루고, 1분 뒤 다시 시도해요 (창이 닫히면 이어서 수집)
        if (e instanceof BrowserBusyError) {
          busy = true;
          break;
        }
        /* 그 밖의 오류는 로그에 기록됨 */
      }
    }
    if (newOnes.length) {
      const latest = db()
        .prepare(
          "SELECT platform, author, rating, content FROM reviews WHERE reply_status != 'posted' AND demo = 0 ORDER BY fetched_at DESC, created_at DESC LIMIT 3",
        )
        .all() as { platform: string; author: string; rating: number; content: string }[];
      const lines = latest.map(
        (r) => `• [${platform(r.platform)?.short}] ${"★".repeat(Math.round(r.rating || 0))} ${r.author ?? ""}: ${(r.content || "").slice(0, 40)}`,
      );
      await notify(`🔔 새 리뷰: ${newOnes.join(", ")}\n${lines.join("\n")}`);
    }
  } finally {
    syncing = false;
    if (busy && !retryTimer) {
      retryTimer = setTimeout(() => {
        retryTimer = null;
        void runSync().catch((e) => log("sync", "error", String(e)));
      }, 60_000);
    }
  }
}

/** 설정이 바뀌면 일정을 다시 잡아요 (1분마다 확인) */
function schedule() {
  const s = getSettings();
  const cfg = `${s.rankCheckTime}|${s.reviewSyncMinutes}`;
  if (cfg === lastConfig) return;
  lastConfig = cfg;
  rankTask?.stop();
  syncTask?.stop();
  const [hh, mm] = (s.rankCheckTime || "09:00").split(":").map((x) => parseInt(x, 10));
  rankTask = cron.schedule(`${mm || 0} ${hh || 9} * * *`, () => void runRanks().catch((e) => log("rank", "error", String(e))), {
    timezone: "Asia/Seoul",
  });
  const every = Math.max(10, parseInt(s.reviewSyncMinutes || "59", 10) || 59);
  const syncCron = every >= 120 ? "7 */2 * * *" : every >= 60 ? "7 * * * *" : `*/${every} * * * *`;
  syncTask = cron.schedule(syncCron, () => void runSync().catch((e) => log("sync", "error", String(e))), {
    timezone: "Asia/Seoul",
  });
  log("worker", "info", `일정 설정: 순위 체크 매일 ${s.rankCheckTime}, 리뷰 확인 ${every}분마다`);
}

schedule();
setInterval(schedule, 60_000);

cron.schedule(
  "*/15 9-19 * * *",
  () =>
    void runRevisitCoupons()
      .then((r) => {
        if (r.issued) void notify(`🎟 재방문 쿠폰 ${r.issued}장 발급 (카카오톡 접수 ${r.sent}건${r.failed ? `, 실패 ${r.failed}건` : ""})`);
      })
      .catch((e) => log("regulars", "error", String(e))),
  { timezone: "Asia/Seoul" },
);
log("worker", "info", "백그라운드 작업 시작");

cron.schedule("10 4 * * *", () => {
  try {
    purgeInactive();
  } catch (e) {
    log("regulars", "error", String(e));
  }
}, { timezone: "Asia/Seoul" });
purgeInactive();
