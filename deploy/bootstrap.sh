#!/usr/bin/env bash
# EC2 instance user-data script. Run as root on first boot (Amazon Linux 2023).
#
# Prerequisites (create before launching the instance — see docs/deploy/aws-ec2.md):
#   - IAM instance role attached to this instance with Batch/Logs/S3/SSM scope
#   - SSM SecureString param holding SANDBOX_API_KEYS JSON, e.g. /sandbox/api-keys
#   - SSM String params for the rest of the env block, e.g. /sandbox/config/*
#
# ponytail: this is a one-shot boot script, not a config-management tool —
# re-running `deploy.sh` (below) is how you push updates, not re-running this file.
set -euo pipefail

REPO_URL="${REPO_URL:?set REPO_URL to this repo's git URL}"
APP_DIR="/opt/sandbox-runtime-phase1"
APP_USER="sandbox"
SSM_PREFIX="/sandbox/config"
SSM_API_KEYS_PARAM="/sandbox/api-keys"

dnf install -y nodejs20 git
ln -sf /usr/bin/node-20 /usr/bin/node 2>/dev/null || true

id -u "$APP_USER" &>/dev/null || useradd --system --create-home --shell /usr/sbin/nologin "$APP_USER"

git clone "$REPO_URL" "$APP_DIR"
cd "$APP_DIR"
git checkout deploy-aws-ec2
npm ci --omit=dev

# Pull config from SSM into the .env file systemd reads via EnvironmentFile.
region="$(curl -s http://169.254.169.254/latest/meta-data/placement/region)"
{
  echo "SANDBOX_ADAPTER=aws-batch"
  echo "AWS_REGION=$region"
  aws ssm get-parameters-by-path --path "$SSM_PREFIX" --region "$region" \
    --query "Parameters[].{Name:Name,Value:Value}" --output text \
    | while read -r name value; do
        key="$(basename "$name")"
        echo "$key=$value"
      done
  api_keys="$(aws ssm get-parameter --name "$SSM_API_KEYS_PARAM" --with-decryption --region "$region" --query 'Parameter.Value' --output text)"
  echo "SANDBOX_API_KEYS=$api_keys"
} > "$APP_DIR/.env"

chown -R "$APP_USER:$APP_USER" "$APP_DIR"
chmod 600 "$APP_DIR/.env"

cp "$APP_DIR/deploy/sandbox.service" /etc/systemd/system/sandbox.service
systemctl daemon-reload
systemctl enable --now sandbox.service
