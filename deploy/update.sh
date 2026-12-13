#!/bin/bash
# 새 버전으로 업데이트: 서버에서 sudo bash /opt/review-hub/deploy/update.sh
set -euo pipefail
cd /opt/review-hub
git pull --ff-only
npm ci
npm run build
systemctl restart review-hub
echo "업데이트 완료"
