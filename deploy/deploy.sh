#!/usr/bin/env bash
# Push an update to an already-bootstrapped instance. Run this on the instance
# (or via SSM Run Command) — not part of the initial boot.
set -euo pipefail

APP_DIR="/opt/sandbox-runtime-phase1"
cd "$APP_DIR"
git pull
npm ci --omit=dev
sudo systemctl restart sandbox.service
sudo systemctl status sandbox.service --no-pager
