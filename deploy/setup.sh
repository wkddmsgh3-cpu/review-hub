#!/bin/bash
# ─────────────────────────────────────────────────────────────
# 리뷰허브 서버 자동 설치 스크립트 (Ubuntu 22.04 / 24.04)
# AWS Lightsail '시작 스크립트' 또는 네이버 클라우드 'Init Script'에 통째로 붙여넣으세요.
# 서버에 공인 IP가 연결된 뒤에 실행돼야 https 주소가 제대로 만들어져요.
# 아래 APP_PASSWORD 한 줄만 사장님 비밀번호로 바꾸면 돼요 (영문+숫자).
# ─────────────────────────────────────────────────────────────
APP_PASSWORD="여기에-앱-비밀번호"
REPO_URL="https://github.com/wkddmsgh3-cpu/review-hub.git"
# ─────────────────────────────────────────────────────────────

set -euo pipefail
exec > >(tee -a /var/log/review-hub-setup.log) 2>&1
export DEBIAN_FRONTEND=noninteractive
APP_DIR=/opt/review-hub

# 메모리가 작은 서버를 위한 스왑 2GB
if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

timedatectl set-timezone Asia/Seoul || true
apt-get update
apt-get install -y curl git ca-certificates debian-keyring debian-archive-keyring apt-transport-https gnupg fonts-noto-cjk xvfb

# Node.js 22
if ! command -v node >/dev/null || [ "$(node -v | cut -c2-3)" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

# 코드 받기 (이미 있으면 최신으로)
if [ -d "$APP_DIR/.git" ]; then git -C "$APP_DIR" pull --ff-only; else git clone "$REPO_URL" "$APP_DIR"; fi
cd "$APP_DIR"
npm ci

# 배달앱 로그인/리뷰 수집용 브라우저 (playwright-core 와 같은 버전)
PW_VER=$(node -p "require('playwright-core/package.json').version")
PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers npx -y "playwright@$PW_VER" install --with-deps chromium
BROWSER_PATH=$(ls -d /opt/pw-browsers/chromium-*/chrome-linux*/chrome | head -1)

# 접속 주소: 서버 IP로 자동 https 주소 만들기 (예: 3-35-10-20.sslip.io)
IP=$(curl -fsSL https://checkip.amazonaws.com | tr -d '[:space:]')
DOMAIN="$(echo "$IP" | tr '.' '-').sslip.io"

cat > .env.local <<ENV
APP_PASSWORD=$APP_PASSWORD
REMOTE_BROWSER=1
BROWSER_PATH=$BROWSER_PATH
PUBLIC_URL=https://$DOMAIN
ENV
chmod 600 .env.local
npm run build

# 서버가 재부팅돼도 자동 실행
cat > /etc/systemd/system/review-hub.service <<UNIT
[Unit]
Description=Review Hub
After=network-online.target

[Service]
WorkingDirectory=$APP_DIR
EnvironmentFile=$APP_DIR/.env.local
Environment=NODE_ENV=production
ExecStart=/usr/bin/npm run start:server
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now review-hub

# https (Caddy가 인증서를 자동으로 발급)
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update && apt-get install -y caddy
fi
cat > /etc/caddy/Caddyfile <<CADDY
$DOMAIN {
  reverse_proxy 127.0.0.1:3000
}
CADDY
systemctl restart caddy

echo "설치 완료! 폰에서 https://$DOMAIN 으로 접속하세요." | tee /opt/review-hub/접속주소.txt
