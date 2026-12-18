#!/bin/bash
# 새 버전으로 업데이트 (앱 설정 > 업데이트 버튼, 또는 서버에서 sudo bash /opt/review-hub/deploy/update.sh)
set -euo pipefail
cd "$(dirname "$0")/.."
echo "최신 코드 받는 중..."
git pull --ff-only
# 쿠팡이츠 로그인용 가상 화면(Xvfb). 없으면 한 번만 설치해요. 실패해도 업데이트는 계속하고, 앱은 화면 없이 열어요
if ! command -v Xvfb >/dev/null 2>&1; then
  echo "가상 화면(Xvfb) 설치 중..."
  export DEBIAN_FRONTEND=noninteractive
  (timeout 300 apt-get install -y xvfb || (timeout 300 apt-get update && timeout 300 apt-get install -y xvfb)) || echo "가상 화면 설치 실패: 쿠팡이츠는 기존처럼 화면 없이 열어요"
fi
echo "부품 설치 중..."
npm ci --no-audit --no-fund
echo "빌드 중... (1~3분)"
npm run build
echo "재시작 중..."
echo "업데이트 완료: $(git log -1 --format='%h %s')"
systemctl restart review-hub
