#!/bin/bash
# 새 버전으로 업데이트 (앱 설정 > 업데이트 버튼, 또는 서버에서 sudo bash /opt/review-hub/deploy/update.sh)
set -euo pipefail
cd "$(dirname "$0")/.."
echo "최신 코드 받는 중..."
git pull --ff-only
echo "부품 설치 중..."
npm ci --no-audit --no-fund
echo "빌드 중... (1~3분)"
npm run build
echo "재시작 중..."
echo "업데이트 완료: $(git log -1 --format='%h %s')"
systemctl restart review-hub
