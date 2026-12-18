import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";

/**
 * 서버에서 "화면 있는 브라우저"를 쓰기 위한 가상 화면(Xvfb).
 *
 * 쿠팡이츠처럼 자동 접속 차단이 강한 사이트는 화면 없는(headless) 브라우저의 로그인을 거부(403)할 수 있어요.
 * 그래서 REMOTE_HEADFUL 에 적힌 플랫폼만 가상 화면 위에서 일반 브라우저로 열어요.
 * Xvfb 가 설치되어 있지 않거나 켜지지 않으면 null 을 돌려주고, 호출한 쪽은 기존처럼 화면 없이 열어요.
 */

/** 가상 화면을 쓸 플랫폼 목록. 기본은 쿠팡이츠만. REMOTE_HEADFUL=none 이면 아무것도 안 써요 */
export function headfulPlatforms(env = process.env.REMOTE_HEADFUL): Set<string> {
  const raw = (env ?? "coupangeats").trim().toLowerCase();
  if (!raw || raw === "none" || raw === "off" || raw === "0") return new Set();
  return new Set(raw.split(/[\s,]+/).filter(Boolean));
}

/** 크롬 실행 파일의 실제 주 버전 (예: 158). 알 수 없으면 null */
let versionCache: { path: string; major: number | null } | null = null;
export function browserMajorVersion(executable: string | undefined): number | null {
  if (!executable) return null;
  if (versionCache?.path === executable) return versionCache.major;
  let major: number | null = null;
  try {
    const out = execFileSync(executable, ["--version"], { timeout: 10_000, stdio: ["ignore", "pipe", "ignore"] }).toString();
    major = parseBrowserMajor(out);
  } catch {
    major = null;
  }
  versionCache = { path: executable, major };
  return major;
}

export function parseBrowserMajor(versionOutput: string): number | null {
  const m = versionOutput.match(/(\d{2,4})\.\d+\.\d+\.\d+/);
  return m ? Number(m[1]) : null;
}

/**
 * 실제 브라우저 버전과 맞춘 안드로이드 크롬 주소창 정보.
 * 실제 안드로이드 크롬은 기기 이름을 숨긴 "Android 10; K" 형식과 "주버전.0.0.0" 을 보내요.
 */
export function mobileUserAgent(major: number) {
  return `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Mobile Safari/537.36`;
}

const DISPLAY_NUM = Math.max(1, Math.min(999, Number(process.env.REMOTE_XVFB_DISPLAY) || 99));
const SOCKET = path.join("/tmp/.X11-unix", `X${DISPLAY_NUM}`);

let xvfb: ChildProcess | null = null;
let starting: Promise<string | null> | null = null;

function findXvfb(): string | null {
  for (const p of ["/usr/bin/Xvfb", "/usr/local/bin/Xvfb"]) if (fs.existsSync(p)) return p;
  return null;
}

function alive(p: ChildProcess | null) {
  return !!p && p.exitCode === null && p.signalCode === null;
}

async function waitFor(check: () => boolean, ms: number) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return check();
}

/** 가상 화면을 켜고 DISPLAY 값(예 ":99")을 돌려줘요. 쓸 수 없으면 null */
export async function ensureDisplay(): Promise<string | null> {
  if (process.platform !== "linux") return null;
  const display = `:${DISPLAY_NUM}`;
  if (alive(xvfb) && fs.existsSync(SOCKET)) return display;
  if (starting) return starting;
  starting = (async () => {
    const bin = findXvfb();
    if (!bin) return null;
    // 이전 실행이 남긴 화면이 살아 있으면 그대로 써요 (서버 재시작 직후 등)
    if (!alive(xvfb) && fs.existsSync(SOCKET) && fs.existsSync(`/tmp/.X${DISPLAY_NUM}-lock`)) {
      try {
        const pid = Number(fs.readFileSync(`/tmp/.X${DISPLAY_NUM}-lock`, "utf8").trim());
        if (pid > 0) {
          process.kill(pid, 0);
          return display;
        }
      } catch {
        // 주인 없는 잠금 파일: Xvfb 가 스스로 정리하거나 새로 띄울 때 덮어써요
      }
    }
    const p = spawn(bin, [display, "-screen", "0", "1280x1024x24", "-nolisten", "tcp", "-ac"], {
      stdio: "ignore",
      detached: false,
    });
    p.on("error", () => {});
    xvfb = p;
    const ok = await waitFor(() => fs.existsSync(SOCKET) || !alive(p), 5000);
    if (!ok || !alive(p) || !fs.existsSync(SOCKET)) {
      try {
        p.kill("SIGKILL");
      } catch {}
      xvfb = null;
      return null;
    }
    return display;
  })().finally(() => {
    starting = null;
  });
  return starting;
}

/** 서버 종료 때 가상 화면도 같이 꺼요 */
function stopDisplay() {
  if (alive(xvfb)) {
    try {
      xvfb!.kill("SIGTERM");
    } catch {}
  }
}
process.once("exit", stopDisplay);
