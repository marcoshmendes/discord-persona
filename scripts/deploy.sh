#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/home/marcos/discord-persona}"
APP_NAME="${APP_NAME:-discord-persona}"
BRANCH="${BRANCH:-main}"

echo "[deploy] app_dir=$APP_DIR branch=$BRANCH"

cd "$APP_DIR"

# The bot writes data/memories.json while it runs; keep that live copy
# instead of resetting it to the one in git.
MEMORIES_BACKUP="$HOME/discord-persona-memories.backup.json"
HAS_MEMORIES_BACKUP=false

if [ -f data/memories.json ]; then
  cp data/memories.json "$MEMORIES_BACKUP"
  HAS_MEMORIES_BACKUP=true
fi

git fetch origin "$BRANCH"
git checkout "$BRANCH"
git reset --hard "origin/$BRANCH"
git clean -fd

if [ "$HAS_MEMORIES_BACKUP" = true ]; then
  cp "$MEMORIES_BACKUP" data/memories.json
fi

npm ci --omit=dev

if pm2 describe "$APP_NAME" >/dev/null 2>&1; then
  pm2 restart "$APP_NAME" --update-env
else
  pm2 start ecosystem.config.cjs
fi

pm2 save
pm2 status "$APP_NAME"
