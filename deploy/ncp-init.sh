#!/bin/bash
APP_PASSWORD="change-me-1234"
REPO_URL="https://github.com/wkddmsgh3-cpu/review-hub.git"

umask 077
mkdir -p /opt
printf 'APP_PASSWORD=%s\nREPO_URL=%s\n' "$APP_PASSWORD" "$REPO_URL" > /root/review-hub-install.env

cat > /opt/review-hub-install.sh <<'EOS'
set -euo pipefail
exec >> /var/log/review-hub-setup.log 2>&1
source /root/review-hub-install.env
APP_DIR=/opt/review-hub
export DEBIAN_FRONTEND=noninteractive

if [ -f /opt/review-hub-installed ]; then exit 0; fi

until curl -fsS -o /dev/null https://checkip.amazonaws.com; do
  echo "waiting for internet (attach a public IP to this server)"
  sleep 30
done

if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

timedatectl set-timezone Asia/Seoul || true
apt-get update
apt-get install -y curl git ca-certificates debian-keyring debian-archive-keyring apt-transport-https gnupg fonts-noto-cjk xvfb

if ! command -v node >/dev/null || [ "$(node -v | cut -c2-3)" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if [ -d "$APP_DIR/.git" ]; then git -C "$APP_DIR" pull --ff-only; else git clone "$REPO_URL" "$APP_DIR"; fi
cd "$APP_DIR"
npm ci

PW_VER=$(node -p "require('playwright-core/package.json').version")
PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers npx -y "playwright@$PW_VER" install --with-deps chromium
BROWSER_PATH=$(ls -d /opt/pw-browsers/chromium-*/chrome-linux*/chrome | head -1)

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

if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update && apt-get install -y caddy
fi
printf '%s {\n  reverse_proxy 127.0.0.1:3000\n}\n' "$DOMAIN" > /etc/caddy/Caddyfile
systemctl restart caddy

echo "https://$DOMAIN" > /opt/review-hub/URL.txt
touch /opt/review-hub-installed
rm -f /root/review-hub-install.env
systemctl disable review-hub-install.service || true
echo "DONE: https://$DOMAIN"
EOS

cat > /etc/systemd/system/review-hub-install.service <<'EOS'
[Unit]
Description=Review Hub installer
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=/bin/bash /opt/review-hub-install.sh
Restart=on-failure
RestartSec=60

[Install]
WantedBy=multi-user.target
EOS

systemctl daemon-reload
systemctl enable review-hub-install.service
systemctl start --no-block review-hub-install.service
