# 원격 로그인 테스트

`npm run build` 후 저장소 루트에서 실행해요. 결과는 `TEST_DIR`(기본 `/tmp/review-hub-test`)에 저장돼요.
상위 프록시를 거쳐야 인터넷에 나가는 개발 환경에서는 `EGRESS_UPSTREAM=<상위 프록시 주소>` 를 같이 넣어요 (운영 서버에서는 넣지 않아요).

| 파일 | 내용 |
| --- | --- |
| `unit.mts` | 주소 허용 정책(정확한 주소만), 출구 프록시 IP 판정(내부망·IPv6·매핑 주소·DNS 섞임), 오류 문구 정리, 같은 프로세스 안 잠금 — `npx tsx tests/remote-login/unit.mts` |
| `locktest.mjs` | 여러 프로세스 잠금 경합: 6개 프로세스 8초 동시 반복, 주인 강제 종료(SIGKILL) 후 대기자 둘의 이어받기 — 주인은 항상 하나 |
| `navtest.mts` | 모의 환경: 허용→허용→비허용 리다이렉트, 자바스크립트·meta 이동, 팝업 첫 주소·팝업 리다이렉트 차단, 새 창 POST 는 보내기 전에 차단, 같은 창 로그인 POST 는 한 번만 전송, 이동 검사 준비 실패 시 설치 실패·이동 차단·팝업 닫기 / 출구 프록시가 내부망(127·10·169.254·::1·localhost)·http 연결을 접속 전에 거절 |
| `failtest.mts` | 브라우저 실행 자체가 실패할 때 잠금이 바로 풀리고, 이후 수집이 정상으로 도는지 |
| `functest.mjs` | 서버를 띄운 뒤 실행: 인증·출처 거부, 연타 시 브라우저 1개, 주소 차단, 가짜 인증값 미기록, 수집 대기·재개, 켜는 중 닫기, 자동 요청은 유휴 연장 안 함, 강제 종료·화면 멈춤 복구 — `node tests/remote-login/functest.mjs <포트>` (서버는 `DATA_DIR=$TEST_DIR/fdata REMOTE_BROWSER=1 APP_PASSWORD=testpw`) |
| `uitest.mjs` | 화면 쪽 시간 제한: 상태 무응답·지연·401·입력칸 없는 화면·서버 실패·서버는 준비됐는데 이미지가 안 옴 때 15초 안내, 60초 안에 이유+다시 시도, 요청 겹침·남은 요청 없음, 첫 화면 뒤 이미지만 멈추면 15초 뒤 안내+다시 시도 — `node tests/remote-login/uitest.mjs <포트>` |
| `lifecycletest.mjs` | 잠금이 브라우저 수명 전체를 덮는지: 켜는 중 닫기, 닫기가 느린(멈춘) 브라우저, 멈춤→오류→바로 재시도, 플랫폼 전환. 200ms마다 다른 연결로 잠금을 잡아 보고, 브라우저 프로세스가 남아 있는데 잠금이 비면 위반 — `node tests/remote-login/lifecycletest.mjs` (서버를 스스로 띄움, `PORT` 기본 3060, 느린 실행 래퍼 사용) |
| `idletest.mjs` | 유휴 만료(워커 함께 실행): 화면·상태 자동 요청만 있으면 `IDLE_MS` 뒤 닫히고 잠금 해제 → 워커 수집 재개. `MODE=extend` 는 중간 조작으로 연장되는지 |
| `netfail.mjs` | 서버 브라우저가 인터넷에 못 나갈 때(즉시 거부/응답 없음) 60초 안에 실패 사유 표시 |
| `workertest.mjs` | 실제 워커: 로그인 창이 열린 동안 예약 수집이 기다리고, 닫으면 다시 수집 (최대 12분) |
| `measure.mjs` | 1 vCPU·1GB cgroup 안에서 네이버 로그인 창 첫 실행 3회·재실행 3회 측정, 워커 함께/없이. 판정은 화면 이미지 기준이라 버전과 상관없이 같아요 (root, cgroup v1 필요) |
| `lockprobe.mts`, `lockworker.mts` | 위 테스트들이 쓰는 보조 스크립트 |

브라우저 경로는 개발 환경 기준(`/opt/pw-browsers`)이라, 다른 환경에서는 스크립트 안의 `BROWSER_PATH`를 맞춰주세요.
