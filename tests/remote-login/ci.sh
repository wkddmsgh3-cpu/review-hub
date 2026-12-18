#!/usr/bin/env bash
# 리뷰허브 원격 로그인 자동 시험 묶음. GitHub Actions 와 개발 컨테이너에서 같은 방식으로 돌려요.
# 사용: bash tests/remote-login/ci.sh fast|browser|network|all
#   fast    : 브라우저 없이 도는 시험 (주소 정책·잠금·진단 원본)
#   browser : 실제 Chromium 으로 도는 시험 (이동 검사·실행 실패·종료 확인·수명주기·소유권·열기 보호·PC 창 유휴)
#   network : 바깥 사이트(네이버) 접속이 필요한 시험 (서버 통합·화면 시간 제한·접속 실패·원격 유휴)
# 미리 필요: npm ci, npm run build(browser·network), /opt/pw-browsers 아래 Chromium, xvfb-run·xdotool(desktopidle)
# 판정: 종료 코드가 0이 아니거나, 출력에 FAIL 줄이 있으면 실패. 시험마다 로그는 $TEST_DIR/logs 에 남아요.
set -u
cd "$(dirname "$0")/../.."
STAGE="${1:-all}"
export TEST_DIR="${TEST_DIR:-$(mktemp -d /tmp/review-hub-ci.XXXXXX)}"
mkdir -p "$TEST_DIR/logs"
FAILS=()
PASSES=()
# 실패 표시: 줄 처음(또는 "[+12s] " 뒤)의 "FAIL ", 또는 줄 끝의 ": FAIL"
FAIL_RE='(^|\] )FAIL( |$)|: FAIL$'

run() { # run <이름> <명령...>
  local name="$1"; shift
  local log="$TEST_DIR/logs/$name.log"
  local t0=$SECONDS
  echo "::group::$name"
  "$@" > "$log" 2>&1
  local code=$?
  cat "$log"
  echo "::endgroup::"
  local secs=$((SECONDS - t0))
  if [ $code -ne 0 ] || grep -qE "$FAIL_RE" "$log"; then
    FAILS+=("$name (종료 코드 $code, ${secs}초)")
    echo "✗ $name 실패 (${secs}초)"
    grep -E "$FAIL_RE" "$log" | head -10 | sed 's/^/    /'
  else
    PASSES+=("$name (${secs}초) $(grep -E 'passed|PASS' "$log" | tail -1 | cut -c1-80)")
    echo "✓ $name 통과 (${secs}초)"
  fi
}

# 시험 서버를 띄워 두고 하는 시험 (functest, uitest)
with_server() { # with_server <포트> <시험 파일>
  local port="$1" test="$2" data="$TEST_DIR/fdata"
  rm -rf "$data"; mkdir -p "$data"
  local bp; bp=$(find /opt/pw-browsers -path '*chromium-*' -name chrome -type f | head -1)
  DATA_DIR="$data" REMOTE_BROWSER=1 APP_PASSWORD=testpw BROWSER_PATH="$bp" setsid npx next start -p "$port" > "$TEST_DIR/logs/server-$port.log" 2>&1 &
  local pid=$!
  export SERVER_LOG="$TEST_DIR/logs/server-$port.log"   # functest 의 인증값 유출 검사가 이 기록을 봐요
  for _ in $(seq 90); do curl -s -o /dev/null "http://localhost:$port/login" && break; sleep 1; done
  node "$test" "$port"
  local code=$?
  # 이 시험이 띄운 서버만 정리해요 (setsid 로 만든 프로세스 그룹)
  kill -TERM -- "-$pid" 2>/dev/null || kill "$pid" 2>/dev/null
  sleep 2
  pkill -f -- "--user-data-dir=$data/browser" 2>/dev/null || true
  return $code
}

stage_fast() {
  run unit npx tsx tests/remote-login/unit.mts
  run locktest node tests/remote-login/locktest.mjs
  run rawcapture npx tsx tests/remote-login/rawcapture.mts
}

stage_browser() {
  run navtest npx tsx tests/remote-login/navtest.mts
  run failtest npx tsx tests/remote-login/failtest.mts
  run cleanuptest node tests/remote-login/cleanuptest.mjs
  run lifecycletest node tests/remote-login/lifecycletest.mjs
  run ownertest node tests/remote-login/ownertest.mjs
  run reviewguard node tests/remote-login/reviewguard.mjs
  if command -v xvfb-run >/dev/null && command -v xdotool >/dev/null; then
    run desktopidle-input xvfb-run -a env IDLE_MS=40000 MODE=input PORT=3067 node tests/remote-login/desktopidle.mjs
    run desktopidle-none xvfb-run -a env IDLE_MS=40000 MODE=none PORT=3068 node tests/remote-login/desktopidle.mjs
  else
    FAILS+=("desktopidle (xvfb-run 또는 xdotool 없음)")
  fi
}

stage_network() {
  run functest with_server 3071 tests/remote-login/functest.mjs
  run uitest with_server 3072 tests/remote-login/uitest.mjs
  run netfail node tests/remote-login/netfail.mjs
  run idletest env IDLE_MS=60000 MODE=none PORT=3040 node tests/remote-login/idletest.mjs
}

case "$STAGE" in
  fast) stage_fast ;;
  browser) stage_browser ;;
  network) stage_network ;;
  all) stage_fast; stage_browser; stage_network ;;
  *) echo "알 수 없는 단계: $STAGE (fast|browser|network|all)"; exit 2 ;;
esac

echo
echo "== 결과 ($STAGE) =="
for p in "${PASSES[@]}"; do echo "✓ $p"; done
for f in "${FAILS[@]}"; do echo "✗ $f"; done
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### 원격 로그인 시험: $STAGE"
    echo
    echo "| 시험 | 결과 |"
    echo "| --- | --- |"
    for p in "${PASSES[@]}"; do echo "| ${p%% (*} | ✓ ${p#* } |"; done
    for f in "${FAILS[@]}"; do echo "| ${f%% (*} | ✗ ${f#* } |"; done
  } >> "$GITHUB_STEP_SUMMARY"
fi
[ ${#FAILS[@]} -eq 0 ]
