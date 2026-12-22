import fs from "node:fs";
process.env.DATA_DIR = `${process.env.TEST_DIR || "/tmp/review-hub-test"}/udata`;
const g = await import("../../src/lib/platforms/guard.ts");
const L = await import("../../src/lib/platforms/lock.ts");
let pass = 0, fail = 0;
const t = (name: string, ok: boolean, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${name} ${d}`); };
for (const h of ["localhost", "127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.0.1", "169.254.169.254", "[::1]", "::ffff:127.0.0.1", "2130706433", "0x7f000001", "foo.internal", "100.64.0.1"]) t(`내부 주소 판정 ${h}`, g.isPrivateHost(h));
for (const h of ["nid.naver.com", "8.8.8.8", "self.baemin.com"]) t(`외부 주소 판정 ${h}`, !g.isPrivateHost(h));
t("naver 허용", g.checkNavigation("naver", "https://new.smartplace.naver.com/x").ok);
t("naver 비허용 baemin", !g.checkNavigation("naver", "https://self.baemin.com/").ok);
t("http 차단", !g.checkNavigation("naver", "http://nid.naver.com/").ok);
t("접미사 위장 차단", !g.checkNavigation("naver", "https://evilnaver.com/").ok);
t("javascript: 차단", !g.checkNavigation("naver", "javascript:alert(1)").ok);
t("내부 요청 차단", !g.isRequestAllowed("http://127.0.0.1:3000/api/platforms"));
t("외부 CDN 허용", g.isRequestAllowed("https://ssl.pstatic.net/a.js"));
t("storableUrl 토큰 제거", g.storableUrl("https://new.smartplace.naver.com/bizes/1/reviews?token=AAA&shopId=3#x") === "https://new.smartplace.naver.com/bizes/1/reviews?shopId=3");
const m = g.safeMessage(new Error("page.goto: net::ERR at https://nid.naver.com/login?ticket=abc&x=1\nCall log: password=hunter2"));
t("오류 문구 정리", !m.includes("ticket=abc") && !m.includes("hunter2"), m);
t("긴 토큰 가림", !g.safeMessage("token eyJhbGciOiJIUzI1NiJ9abcdefghijklmnopqrstuvwxyz0123456789").includes("eyJhbGciOiJIUzI1NiJ9abcdefghijklmnop"));
// 잠금 (같은 프로세스 안: 웹 서버의 로그인 창 vs 수동 수집)
t("잠금 획득", !!L.tryAcquire("A", "naver", "login"));
t("같은 주인 재획득은 그대로", !!L.tryAcquire("A", "naver", "login"));
t("같은 프로세스의 다른 주인은 획득 불가", !L.tryAcquire("B", "naver", "sync"));
L.releaseLock("B");
t("다른 주인 해제 요청은 무시", !L.tryAcquire("B2", "naver", "sync") && L.holds("A"));
t("안내 메모는 주인 정보", L.readLock()?.owner === "A");
fs.writeFileSync(process.env.DATA_DIR + "/browser-lock.info", "{broken");
t("메모가 깨져도 잠금은 유지", !L.tryAcquire("C", "naver", "sync") && L.readLock() === null);
L.releaseLock("A");
t("주인 해제 후 획득 가능", !!L.tryAcquire("D", "naver", "sync"));
L.releaseLock("D");
t("해제 후 메모 비움", L.readLock() === null);
// 출구 프록시 IP 판정
const E = await import("../../src/lib/platforms/egress.ts");
for (const ip of ["127.0.0.1", "10.0.0.5", "172.31.255.1", "192.168.1.1", "169.254.169.254", "100.100.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "::ffff:10.0.0.1", "::ffff:7f00:1", "fe80::1", "fd00::1", "64:ff9b::a00:1", "2002:a00:1::1", "198.18.0.1"])
  t(`차단 IP ${ip}`, E.isBlockedIp(ip));
for (const ip of ["8.8.8.8", "223.130.200.104", "2001:4860:4860::8888", "::ffff:8.8.8.8"]) t(`허용 IP ${ip}`, !E.isBlockedIp(ip));
const fake = async (h: string) => ({ "rebind.test": ["8.8.8.8", "127.0.0.1"], "meta.test": ["169.254.169.254"], "ok.test": ["8.8.4.4"] } as Record<string, string[]>)[h] ?? [];
t("내부 IP가 섞인 이름 거절", !(await E.decide("rebind.test", 443, fake)).ok);
t("메타데이터로 풀리는 이름 거절", !(await E.decide("meta.test", 443, fake)).ok);
t("443 외 포트 거절", !(await E.decide("ok.test", 8443, fake)).ok);
const d = await E.decide("ok.test", 443, fake);
t("검사한 IP로 접속", d.ok && d.ip === "8.8.4.4");
t("IP 직접 입력(내부) 거절", !(await E.decide("10.1.1.1", 443, fake)).ok);
t("localhost 이름 거절", !(await E.decide("localhost", 443, fake)).ok);
// 허용 주소: 정확히 같은 주소만
t("naver 확인된 주소 허용", g.checkNavigation("naver", "https://new-m.smartplace.naver.com/").ok);
t("naver 하위 도메인 자동 허용 안 함", !g.checkNavigation("naver", "https://evil.naver.com/").ok);
t("ddangyo 로그인 주소 허용", g.checkNavigation("ddangyo", "https://boss2.shinhan.com/").ok);
t("ddangyo 입점 주소 허용", g.checkNavigation("ddangyo", "https://boss.ddangyo.com/join").ok);
t("baemin 로그인 주소 허용", g.checkNavigation("baemin", "https://biz-member.baemin.com/login").ok);
t("baemin 셀프서비스 주소 허용", g.checkNavigation("baemin", "https://self.baemin.com/").ok);
t("yogiyo 사장님 주소 허용", g.checkNavigation("yogiyo", "https://ceo.yogiyo.co.kr/").ok);
t("coupangeats 로그인 주소 허용", g.checkNavigation("coupangeats", "https://store.coupangeats.com/merchant/login").ok);
// 브라우저 프로세스 찾기: 리눅스(ps) / 윈도우(PowerShell) 양쪽 형식
const B = await import("../../src/lib/platforms/browser.ts");
const lin = [
  { pid: 11, args: "/opt/chrome --user-data-dir=/srv/rh/data/browser/naver --headless" },
  { pid: 12, args: "/opt/chrome --type=renderer --user-data-dir=/srv/rh/data/browser/baemin" },
  { pid: 13, args: "/opt/chrome --user-data-dir=/srv/rh/data/browser-other/x" },
  { pid: 14, args: "/opt/chrome --user-data-dir=/srv/other/data/browser/naver" },
];
t("리눅스: 리뷰허브 프로필만 찾음", JSON.stringify(B.matchBrowserPids(lin, "/srv/rh/data", false)) === "[11,12]");
const winJson = JSON.stringify([
  { ProcessId: 4, CommandLine: null },
  { ProcessId: 101, CommandLine: '"C:\\Program Files\\chrome.exe" "--user-data-dir=C:\\Users\\Sajang Nim\\review-hub\\data\\browser\\naver" --no-first-run' },
  { ProcessId: 102, CommandLine: "chrome.exe --type=gpu-process --user-data-dir=c:\\users\\sajang nim\\REVIEW-HUB\\data\\browser\\naver" },
  { ProcessId: 103, CommandLine: "chrome.exe --user-data-dir=C:\\Users\\other\\data\\browser\\naver" },
]);
const wp = B.parseWinProcs(winJson);
t("윈도우: PowerShell 목록 해석", wp.length === 4 && wp[0].args === "" && wp[1].pid === 101);
t("윈도우: 따옴표·공백·대소문자 달라도 찾음", JSON.stringify(B.matchBrowserPids(wp, "C:\\Users\\Sajang Nim\\review-hub\\data", true)) === "[101,102]");
t("윈도우: 프로세스 하나면 객체로 와도 해석", B.parseWinProcs('{"ProcessId":7,"CommandLine":"x"}').length === 1 && B.parseWinProcs("").length === 0);
// 가상 화면(화면 있는 브라우저) 설정
const D = await import("../../src/lib/platforms/display.ts");
t("가상 화면 기본값은 쿠팡이츠만", JSON.stringify([...D.headfulPlatforms(undefined)]) === '["coupangeats"]');
t("가상 화면 끄기(none)", D.headfulPlatforms("none").size === 0 && D.headfulPlatforms("").size === 0);
t("가상 화면 여러 플랫폼", D.headfulPlatforms("CoupangEats, yogiyo").has("yogiyo") && D.headfulPlatforms("coupangeats yogiyo").size === 2);
t("브라우저 버전 해석", D.parseBrowserMajor("Chromium 158.0.8127.88 ") === 158 && D.parseBrowserMajor("Google Chrome 131.0.6778.85") === 131 && D.parseBrowserMajor("oops") === null);
t("UA 버전 일치", D.mobileUserAgent(158).includes("Chrome/158.0.0.0 Mobile") && D.mobileUserAgent(158).includes("Android 10; K"));
t("버전 확인 실패 시 null", D.browserMajorVersion("/nonexistent/chrome") === null && D.browserMajorVersion(undefined) === null);
console.log(`${pass}/${pass + fail} passed`);
if (fail) process.exit(1);
