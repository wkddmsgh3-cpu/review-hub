# 원격 로그인 테스트

`npm run build` 후 저장소 루트에서 실행해요. 결과는 `TEST_DIR`(기본 `/tmp/review-hub-test`)에 저장돼요.
상위 프록시를 거쳐야 인터넷에 나가는 개발 환경에서는 `EGRESS_UPSTREAM=<상위 프록시 주소>` 를 같이 넣어요 (운영 서버에서는 넣지 않아요).

## 한 번에 돌리기 (자동 시험)

`bash tests/remote-login/ci.sh fast|browser|network|all` 로 아래 시험을 묶어서 돌려요. 종료 코드가 0이 아니거나 출력에 `FAIL` 줄이 있으면 실패로 쳐요. 시험마다 기록은 `$TEST_DIR/logs` 에 남아요.

- `fast`: unit, locktest, rawcapture (브라우저 없음)
- `browser`: navtest, failtest, cleanuptest, lifecycletest, ownertest, reviewguard, desktopidle (Chromium, Xvfb·xdotool)
- `network`: functest, uitest, netfail, idletest (네이버 접속 필요)

GitHub Actions(`.github/workflows/test.yml`)가 PR 과 `main`·`claude/**` 브랜치 push 때마다 같은 스크립트를 돌려요.
- 순서: 타입 검사·린트·빌드·`fast` → `browser`, `network` 를 나란히 실행해요.
- 실패하면 시험 기록을 7일 동안 보관해요.
- 배포·병합·비밀값 사용은 하지 않아요.

| 파일 | 내용 |
| --- | --- |
| `unit.mts` | 주소 허용 정책(정확한 주소만), 출구 프록시 IP 판정(내부망·IPv6·매핑 주소·DNS 섞임), 오류 문구 정리, 같은 프로세스 안 잠금, 브라우저 프로세스 찾기(리눅스 ps·윈도우 PowerShell 형식, 따옴표·공백·대소문자) — `npx tsx tests/remote-login/unit.mts` |
| `locktest.mjs` | 여러 프로세스 잠금 경합: 6개 프로세스 8초 동시 반복, 주인 강제 종료(SIGKILL) 후 대기자 둘의 이어받기 — 주인은 항상 하나 |
| `navtest.mts` | 모의 환경: 허용→허용→비허용 리다이렉트, 자바스크립트·meta 이동, 팝업 첫 주소·팝업 리다이렉트 차단, 새 창 POST 는 보내기 전에 차단, 같은 창 로그인 POST 는 한 번만 전송, 이동 검사 준비 실패 시 설치 실패·이동 차단·팝업 닫기, 코드로 연 새 탭은 준비 전 이동 차단·준비 후 정상 이동·리다이렉트 차단 / 출구 프록시가 내부망(127·10·169.254·::1·localhost)·http 연결을 접속 전에 거절 |
| `failtest.mts` | 브라우저 실행 자체가 실패할 때 잠금이 바로 풀리고, 이후 수집이 정상으로 도는지 |
| `functest.mjs` | 서버를 띄운 뒤 실행: 인증·출처 거부, 연타 시 브라우저 1개, 주소 차단, 가짜 인증값 미기록, 수집 대기·재개, 켜는 중 닫기, 자동 요청은 유휴 연장 안 함, 강제 종료·화면 멈춤 복구 — `node tests/remote-login/functest.mjs <포트>` (서버는 `DATA_DIR=$TEST_DIR/fdata REMOTE_BROWSER=1 APP_PASSWORD=testpw`) |
| `uitest.mjs` | 화면 쪽 시간 제한: 상태 무응답·지연·401·입력칸 없는 화면·서버 실패·서버는 준비됐는데 이미지가 안 옴 때 15초 안내, 60초 안에 이유+다시 시도, 요청 겹침·남은 요청 없음, 첫 화면 뒤 이미지만 멈추면 15초 뒤 안내+다시 시도 — `node tests/remote-login/uitest.mjs <포트>` |
| `lifecycletest.mjs` | 잠금이 브라우저 수명 전체를 덮는지: 켜는 중 닫기, 닫기가 느린(멈춘) 브라우저, 멈춤→오류→바로 재시도, 플랫폼 전환. 200ms마다 다른 연결로 잠금을 잡아 보고, 브라우저 프로세스가 남아 있는데 잠금이 비면 위반 — `node tests/remote-login/lifecycletest.mjs` (서버를 스스로 띄움, `PORT` 기본 3060, 느린 실행 래퍼 사용) |
| `cleanuptest.mjs` | 브라우저 종료 확인 실패(결과 false·확인 중 예외) 때 잠금 유지: 로그인 창 닫기·리뷰 수집·초기화 실패(이동 검사 설치 실패)·실행 실패 각각에서 다른 프로세스 잠금 획득 실패, 새 로그인·수집은 이유와 함께 즉시 거절, 고장을 없애면 수동/자동 재확인으로 한 번만 해제되고 수집 재개, 실행 전 남은 브라우저가 있으면 새로 띄우지 않음 — `node tests/remote-login/cleanuptest.mjs` (서버를 스스로 띄움, `REVIEWHUB_TEST_FAULTS=1` 시험 전용 고장 주입, `PORT` 기본 3065) |
| `ownertest.mjs` | 잠금 소유자만 브라우저를 정리하는지: 별도 워커 프로세스(`syncworker.mts`)가 실제 Chromium 으로 수집하는 동안 로그인 창이 잠금을 기다리다가 ① 취소 ② 45초 대기 만료 ③ 플랫폼 전환될 때 워커 브라우저 유지·수집 정상 완료·잠금 미소유자의 전체 정리 호출 0회, ④ 워커가 끝나는 순간 전후(0~2초)로 닫아도 잠금·브라우저가 남지 않음 — `node tests/remote-login/ownertest.mjs` (서버를 스스로 띄움, `APP_DIR` 로 다른 빌드 폴더 검사 가능, `PORT` 기본 3066) |
| `desktopidle.mjs` | PC 설치(원격 화면 아님)에서 뜬 창을 직접 조작(가상 화면 Xvfb + xdotool 실제 마우스 입력)하면 유휴 만료가 미뤄지고, 멈추면 유휴 시간 뒤 닫히는지. 조작이 없으면 유휴 시간 뒤 닫히는지 — `xvfb-run -a env IDLE_MS=40000 MODE=input|none node tests/remote-login/desktopidle.mjs` (서버를 스스로 띄움, `PORT` 기본 3067) |
| `headful.mts` | 서버 모드에서 쿠팡이츠(기본, `REMOTE_HEADFUL` 로 변경)만 가상 화면(Xvfb) 위 "화면 있는 브라우저"로 여는지, 가상 화면은 하나만 켜지는지, 쿠팡이츠의 주소창 정보(UA)가 실제 브라우저 버전과 같은지, 다른 플랫폼·`REMOTE_HEADFUL=none` 은 기존 그대로(화면 없음·기존 UA)인지, 화면 캡처가 되는지, 준비됐다고 알렸지만 연결이 안 되는 가상 화면은 쓰지 않는지(가짜 Xvfb), 화면 있는 브라우저가 실패하면 화면 없이 다시 여는지, SIGTERM·SIGINT 로 끝나도 띄운 Xvfb 를 끄는지(`headful-sig.mts`, `fixtures/`). 인터넷 없이 가짜 페이지만 써요 — `npx tsx tests/remote-login/headful.mts` (Xvfb 필요) |
| `coupangtest.mts` | 쿠팡이츠 리뷰 가져오기: 리뷰 화면이 처음엔 오늘 하루치만 부르는 상황을 가짜 화면·리뷰 API 로 만들고, 실제 수집(`syncPlatform`)이 화면의 첫 요청에서 가게 번호·머리글을 받아 최근 30일을 5개씩 쪽마다 가져와 저장하는지(작성자·메뉴·답글·별점만 있는 리뷰 포함), 긴 기간이 거절되면 7일로 다시 하는지, 화면이 리뷰를 안 부르면 이유를 기록하는지. 인터넷 없이 실행, `REVIEWHUB_TEST_FAULTS=1` 시험 전용 훅 사용 — `npx tsx tests/remote-login/coupangtest.mts` |
| `navertest.mts` | 네이버 스마트플레이스 리뷰 인식: 리뷰 화면의 getReviews 응답에서 손님 리뷰(content.text)·사장님 답글(reply.text)·작성자·작성일을 제자리에 넣는지, 같은 화면이 부르는 'AI 답글 추천' 목록은 리뷰로 저장하지 않는지(전용 인식기·자동 인식기 모두), 예전에 잘못 저장된 추천 답글 줄을 진짜 리뷰를 받은 수집에서만 정리하고 답글 등록한 줄·예시·다른 플랫폼은 남기는지. 인터넷 없이 실행 — `npx tsx tests/remote-login/navertest.mts` |
| `rawcapture.mts` | 진단용 원본 저장(`CAPTURE_RAW=1`): 인식기가 모르는 형식이어도 원본을 남기는지, 같은 사이트·크기·주소에 review·xhr/fetch 제한은 그대로인지 — `npx tsx tests/remote-login/rawcapture.mts` |
| `reviewguard.mjs` | 리뷰 화면의 '플랫폼에서 열기'(action open)도 원격 보호를 거치는지: 서버 모드에 앱 비밀번호가 없으면 거부·브라우저 안 뜸(초안 저장은 그대로), 비밀번호가 있으면 쿠키 없을 때 거부·있을 때 열림 — `node tests/remote-login/reviewguard.mjs` (서버를 스스로 띄움, 포트 3073·3074) |
| `idletest.mjs` | 유휴 만료(워커 함께 실행): 화면·상태 자동 요청만 있으면 `IDLE_MS` 뒤 닫히고 잠금 해제 → 워커 수집 재개. `MODE=extend` 는 중간 조작으로 연장되는지 |
| `netfail.mjs` | 서버 브라우저가 인터넷에 못 나갈 때(즉시 거부/응답 없음) 60초 안에 실패 사유 표시 |
| `workertest.mjs` | 실제 워커: 로그인 창이 열린 동안 예약 수집이 기다리고, 닫으면 다시 수집 (최대 12분) |
| `measure.mjs` | 1 vCPU·1GB cgroup 안에서 네이버 로그인 창 첫 실행 3회·재실행 3회 측정, 워커 함께/없이. 판정은 화면 이미지 기준이라 버전과 상관없이 같아요 (root, cgroup v1 필요) |
| `lockprobe.mts`, `lockworker.mts` | 위 테스트들이 쓰는 보조 스크립트 |

브라우저 경로는 개발 환경 기준(`/opt/pw-browsers`)이라, 다른 환경에서는 스크립트 안의 `BROWSER_PATH`를 맞춰주세요.
