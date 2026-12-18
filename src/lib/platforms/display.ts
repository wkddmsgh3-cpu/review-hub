import fs from "node:fs";
import path from "node:path";
import net from "node:net";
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

let xvfb: ChildProcess | null = null;
let ownDisplay: string | null = null;
let starting: Promise<string | null> | null = null;

function findXvfb(): string | null {
  // XVFB_PATH: Xvfb 위치가 특이할 때(또는 시험용 가짜 Xvfb)
  for (const p of [process.env.XVFB_PATH, "/usr/bin/Xvfb", "/usr/local/bin/Xvfb"]) if (p && fs.existsSync(p)) return p;
  return null;
}

function alive(p: ChildProcess | null) {
  return !!p && p.exitCode === null && p.signalCode === null;
}

/** 소켓 파일이 있는지가 아니라, 실제로 X 서버에 연결되는지 확인해요 (죽은 Xvfb 가 남긴 소켓은 연결 거부) */
export function canConnect(display: string, ms = 2000): Promise<boolean> {
  const num = display.replace(/^:/, "").split(".")[0];
  if (!/^\d+$/.test(num)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const sock = net.createConnection({ path: path.join("/tmp/.X11-unix", `X${num}`) });
    const done = (ok: boolean) => {
      clearTimeout(timer);
      sock.destroy();
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), ms);
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
  });
}

/**
 * 이 프로세스가 직접 띄운 가상 화면만 써요 (다른 프로세스나 이전 실행이 남긴 화면은 쓰지 않아요).
 * 번호는 Xvfb 가 비어 있는 것을 골라(-displayfd) 연결 준비가 끝났을 때 알려줘요.
 * 쓸 수 없으면 null
 */
export async function ensureDisplay(): Promise<string | null> {
  if (process.platform !== "linux") return null;
  if (ownDisplay && alive(xvfb) && (await canConnect(ownDisplay))) return ownDisplay;
  if (starting) return starting;
  starting = (async () => {
    stopDisplay();
    const bin = findXvfb();
    if (!bin) return null;
    const p = spawn(bin, ["-displayfd", "3", "-screen", "0", "1280x1024x24", "-nolisten", "tcp"], {
      stdio: ["ignore", "ignore", "ignore", "pipe"],
    });
    p.on("error", () => {});
    xvfb = p;
    const display = await new Promise<string | null>((resolve) => {
      let buf = "";
      const timer = setTimeout(() => finish(null), 10_000);
      function finish(v: string | null) {
        clearTimeout(timer);
        p.off("exit", onExit);
        resolve(v);
      }
      const onExit = () => finish(null);
      p.once("exit", onExit);
      const fd3 = p.stdio[3] as NodeJS.ReadableStream | null;
      fd3?.on("data", (d) => {
        buf += d.toString();
        const m = buf.match(/^(\d+)\s*\n/);
        if (m) finish(`:${m[1]}`);
      });
      fd3?.on("error", () => finish(null));
    });
    if (!display || !alive(p) || !(await canConnect(display))) {
      stopDisplay();
      return null;
    }
    ownDisplay = display;
    watchSignals();
    return display;
  })().finally(() => {
    starting = null;
  });
  return starting;
}

/** 이 프로세스가 띄운 가상 화면을 꺼요 */
export function stopDisplay() {
  const p = xvfb;
  xvfb = null;
  ownDisplay = null;
  if (alive(p)) {
    try {
      p!.kill("SIGTERM");
    } catch {}
  }
}

// 정상 종료뿐 아니라 SIGTERM·SIGINT 로 끝날 때도 가상 화면을 꺼요.
// 다른 처리기가 없으면 원래 동작(그 신호로 종료)을 그대로 이어요
let watching = false;
function watchSignals() {
  if (watching) return;
  watching = true;
  process.once("exit", stopDisplay);
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
    const handler = () => {
      stopDisplay();
      if (process.listenerCount(sig) === 0) process.kill(process.pid, sig);
    };
    process.once(sig, handler);
  }
}
