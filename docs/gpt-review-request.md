# 검수 요청: 원격 로그인 화면이 너무 느리게 떠요

아래 내용을 그대로 ChatGPT에 붙여넣으세요. 코드 전체는 공개 저장소에 있어요: https://github.com/wkddmsgh3-cpu/review-hub

---

너는 시니어 웹/인프라 엔지니어야. 내가 만든 개인용 웹앱 "리뷰허브"를 검수해줘.
특히 **"플랫폼 연결" 탭의 원격 로그인 화면이 너무 느리게 뜨는 문제**에 대한 원인 분석과 개선안을 듣고 싶어.

## 앱 개요
- 식당 사장 1명이 휴대폰으로만 쓰는 앱 (PC 없음).
- 배민·요기요·쿠팡이츠·땡겨요·네이버 스마트플레이스 리뷰를 한 곳에서 보고, 답글 작성, 네이버 키워드 순위 매일 알림(카카오톡).
- 스택: Next.js 16 (App Router) + better-sqlite3 + node-cron 워커 + Playwright(playwright-core) Chromium.
- 서버: 네이버 클라우드(NCP) Ubuntu, **1 vCPU / 1GB RAM + 2GB 스왑**, Caddy로 HTTPS. 웹 서버와 워커가 같은 서버에서 동시에 실행돼.

## 원격 로그인 구조
배달앱 사장님 사이트는 공식 API가 없어서, 서버의 Chromium으로 각 사이트에 로그인해 두고 그 세션(쿠키)으로 리뷰를 가져와.
서버에는 화면이 없으니 휴대폰에서 원격으로 조작해:

1. 폰에서 "로그인 창 열기" → `POST /api/platforms/:id {action:"login"}`
   - `chromium.launchPersistentContext(data/browser/<플랫폼>)` (headless)
   - 안드로이드 폰 흉내: viewport 412x839, deviceScaleFactor 1.5, isMobile, hasTouch, 갤럭시 UA
   - 저메모리 옵션: `--disable-dev-shm-usage --disable-gpu --renderer-process-limit=2 --js-flags=--max-old-space-size=256` 등, media 요청 차단
   - `page.goto(로그인URL)` 은 기다리지 않고 바로 응답
   - 모든 JSON 응답을 가로채서 기록(리뷰 자동 인식용)
2. 폰 화면은 `<img src="/api/platforms/:id/screen?t=n">` 를 이전 이미지가 도착한 뒤 1초마다 다시 요청 (JPEG 폴링)
   - 서버: CDP `Page.captureScreenshot` (jpeg, quality 45, optimizeForSpeed), 10초 타임아웃
   - (이전엔 `page.screenshot()` 이었는데 글꼴 로딩 대기 때문에 1GB 서버에서 계속 8초 타임아웃 → 수정함)
3. 터치/입력은 `POST {action:"input"}` → `page.touchscreen.tap`, `keyboard.type`, `mouse.wheel` 등

## 증상
- 네이버 플레이스 로그인 화면이 뜨는 데만 **5분 이상** 걸렸고, 뜬 화면도 로그인 화면이 아니었음.
- 최근엔 "서버에서 브라우저를 켜는 중이에요"에서 더 진행이 안 됨 (화면이 한 장도 안 옴).
- 같은 코드가 일반 개발 환경(넉넉한 CPU/메모리)에서는 1초 안에 네이버 로그인 화면이 뜸.
- 해외 데이터센터 IP에서 테스트했을 때 배민("비정상 동작 감지"), 요기요·쿠팡이츠("Access Denied")는 차단됨. 실제 서버는 한국 IP라 결과가 다를 수 있음.

## 궁금한 점
1. 1GB 서버에서 Chromium 원격 조작이 이렇게 느린 주된 원인은 뭐라고 봐? (메모리/스왑, CPU, 페이지 무게, 스크린샷 방식 등)
2. 지금 구조에서 코드로 개선할 수 있는 것 우선순위 (예: CDP screencast 사용, 리소스 차단 범위, Chromium 옵션, 동시 실행 제한, 워커와 분리 등)
3. 서버를 2GB(또는 그 이상)로 올리는 게 현실적으로 필요한지, 어느 사양이면 충분할지
4. 이 "서버 브라우저 + 폰에서 원격 조작" 방식 자체보다 나은 대안이 있는지
   (조건: 사장 본인 계정·가게 1개, PC 없음, 플랫폼 비밀번호는 앱에 저장하지 않는 걸 선호)
5. 보안상 위험하거나 놓친 부분

## 핵심 코드
- 브라우저 실행: `src/lib/platforms/browser.ts`
- 로그인 창 열기: `src/lib/platforms/sync.ts` 의 `openLoginWindow`
- 화면 캡처: `src/app/api/platforms/[id]/screen/route.ts`
- 원격 조작 API: `src/app/api/platforms/[id]/route.ts`
- 폰 화면 컴포넌트: `src/components/RemoteScreen.tsx`
- 서버 설치 스크립트: `deploy/ncp-init.sh`

답변은 한국어로, 비개발자도 이해할 수 있게 쉬운 말로 결론부터 써주고, 개발자용 세부 내용은 뒤에 따로 정리해줘.
