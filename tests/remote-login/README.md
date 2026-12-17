# 원격 로그인 테스트

`npm run build` 후 저장소 루트에서 실행해요. 결과는 `TEST_DIR`(기본 `/tmp/review-hub-test`)에 저장돼요.

| 파일 | 내용 |
| --- | --- |
| `unit.mts` | 주소 허용 정책, 오류 문구 정리, 브라우저 잠금(획득·해제·비정상 종료·유휴 만료·pid 재사용) — `npx tsx tests/remote-login/unit.mts` |
| `functest.mjs` | 서버를 띄운 뒤 실행: 인증·출처 거부, 연타 시 브라우저 1개, 주소 차단, 가짜 인증값 미기록, 수집 대기·재개, 강제 종료·화면 멈춤 복구 — `node tests/remote-login/functest.mjs <포트>` (서버는 `DATA_DIR=$TEST_DIR/fdata REMOTE_BROWSER=1 APP_PASSWORD=testpw`) |
| `netfail.mjs` | 서버 브라우저가 인터넷에 못 나갈 때(즉시 거부/응답 없음) 60초 안에 실패 사유 표시 |
| `workertest.mjs` | 실제 워커: 로그인 창이 열린 동안 예약 수집이 기다리고, 닫으면 다시 수집 (최대 12분) |
| `measure.mjs` | 1 vCPU·1GB cgroup 안에서 네이버 로그인 창 첫 실행 3회·재실행 3회 측정 (root, cgroup v1 필요) |

브라우저 경로는 개발 환경 기준(`/opt/pw-browsers`)이라, 다른 환경에서는 스크립트 안의 `BROWSER_PATH`를 맞춰주세요.
