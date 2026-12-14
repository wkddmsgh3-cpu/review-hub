import { NextResponse, connection } from "next/server";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { fail } from "@/lib/http";

const run = promisify(execFile);
const APP_DIR = process.cwd();
const LOG = path.join(APP_DIR, "data", "update.log");

async function git(...args: string[]) {
  const { stdout } = await run("git", ["-C", APP_DIR, ...args], { timeout: 20000 });
  return stdout.trim();
}

/** 현재 버전과 GitHub 최신 버전 비교 */
export async function GET() {
  await connection();
  try {
    const current = await git("rev-parse", "--short", "HEAD");
    const currentMsg = await git("log", "-1", "--format=%s");
    let latest = "";
    try {
      const out = await git("ls-remote", "origin", "refs/heads/main");
      latest = out.split(/\s+/)[0]?.slice(0, current.length) ?? "";
    } catch {
      latest = "";
    }
    const log = fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").split("\n").slice(-15).join("\n") : "";
    return NextResponse.json({
      canUpdate: process.env.REMOTE_BROWSER === "1",
      current,
      currentMsg,
      latest,
      hasUpdate: !!latest && latest !== current,
      log,
    });
  } catch (e) {
    return fail(e, 500);
  }
}

/** 서버에서 업데이트 실행: 최신 코드 받기 → 설치 → 빌드 → 재시작 (2~5분) */
export async function POST() {
  if (process.env.REMOTE_BROWSER !== "1") return fail("서버에서만 쓸 수 있어요. PC에서는 직접 업데이트해주세요");
  const script = path.join(APP_DIR, "deploy", "update.sh");
  if (!fs.existsSync(script)) return fail("업데이트 스크립트가 없어요");
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  fs.writeFileSync(LOG, `[${new Date().toLocaleString("ko-KR")}] 업데이트 시작\n`);
  const out = fs.openSync(LOG, "a");
  // 앱 재시작에 휩쓸리지 않도록 별도 작업으로 실행
  const useSystemdRun = fs.existsSync("/usr/bin/systemd-run");
  const cmd = useSystemdRun ? "/usr/bin/systemd-run" : "/usr/bin/setsid";
  const args = useSystemdRun
    ? ["--unit", `review-hub-update-${Date.now()}`, "--collect", "--pipe", "--quiet", "/bin/bash", script]
    : ["/bin/bash", script];
  const child = spawn(cmd, args, { detached: true, stdio: ["ignore", out, out] });
  child.unref();
  return NextResponse.json({ ok: true });
}
