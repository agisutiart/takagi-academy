#!/usr/bin/env bash
set -euo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_DIR="/home/takagiacademy/htdocs/takagiacademy.com"

rsync -a --delete \
  --exclude ".git" \
  --exclude "deploy.sh" \
  --exclude "README.md" \
  --exclude ".well-known" \
  "$SRC_DIR/" "$TARGET_DIR/"

chown -R takagiacademy:takagiacademy "$TARGET_DIR"
find "$TARGET_DIR" -type d -exec chmod 750 {} +
find "$TARGET_DIR" -type f -exec chmod 640 {} +

echo "Deployed cleanly to $TARGET_DIR"
