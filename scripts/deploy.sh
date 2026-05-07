#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/home/marcos/discord-persona}"
APP_NAME="${APP_NAME:-discord-persona}"
BRANCH="${BRANCH:-main}"

echo "[deploy] app_dir=$APP_DIR branch=$BRANCH"

cd "$APP_DIR"

git fetch origin "$BRANCH"
git checkout "$BRANCH"
git reset --hard "origin/$BRANCH"
git clean -fd
npm ci --omit=dev

if pm2 describe "$APP_NAME" >/dev/null 2>&1; then
  pm2 restart "$APP_NAME" --update-env
else
  pm2 start ecosystem.config.cjs
fi

pm2 save
pm2 status "$APP_NAME"
