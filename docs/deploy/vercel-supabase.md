# Deploying the control plane to Vercel + Supabase

Track B of the two parallel deployment options (see [aws-ec2.md](aws-ec2.md) for
the other). Near-$0 marginal cost if you already pay for Vercel/Supabase Pro,
scales to zero when idle — matching the philosophy already used for the AWS
Batch compute environment itself.

## 1. Supabase project + schema

Create a Supabase project, then apply the schema:

```bash
psql "$SUPABASE_DIRECT_CONNECTION_STRING" -f supabase/migrations/001_init.sql
```

Use Supabase's **pooler** connection string (port 6543, transaction mode) as
`DATABASE_URL` in Vercel, not the direct connection — serverless cold starts
open many short-lived connections, and the pooler is what keeps that from
hitting Supabase's connection cap. `src/store/postgres-client.ts` keeps one
connection per warm invocation (`max: 1`), which pairs correctly with the
pooler.

## 2. AWS access — static keys, not a role

Vercel functions cannot assume an AWS IAM role. Create an IAM **user** (not
the broad `dustin.simple` personal user) scoped exactly like
`dustin-sandbox-submitter` — see [aws-ec2.md](aws-ec2.md)'s IAM policy JSON
for the exact action list (Batch submit/describe, the specific log group,
the specific artifact bucket). This is an accepted, deliberate risk tradeoff
identical to what's running on a laptop today — not solved with
OIDC/federation for this pilot.

## 3. Environment variables (Vercel project settings)

| Variable | Value |
|---|---|
| `DATABASE_URL` | Supabase pooler connection string |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | the scoped IAM user's keys |
| `AWS_REGION` | `us-east-1` |
| `SANDBOX_ADAPTER` | `aws-batch` |
| `SANDBOX_AWS_BATCH_JOB_QUEUE` | `dustin-sandbox-queue` |
| `SANDBOX_AWS_BATCH_JOB_ROLE_ARN` | `arn:aws:iam::134465905503:role/dustin-sandbox-batch-job-role` |
| `SANDBOX_AWS_BATCH_EXECUTION_ROLE_ARN` | `arn:aws:iam::134465905503:role/dustin-sandbox-batch-execution-role` |
| `SANDBOX_AWS_LOG_GROUP` | `/dustin-sandbox/job` |
| `SANDBOX_ARTIFACT_BUCKET` | `simplebiz-dustin-sandbox-artifacts` |
| `SANDBOX_API_KEYS` | JSON map of key → `{id, role, team}` |
| `CRON_SECRET` | random secret — Vercel sends it back as `Authorization: Bearer $CRON_SECRET` on cron-triggered requests |

Mark `DATABASE_URL`, `AWS_SECRET_ACCESS_KEY`, `SANDBOX_API_KEYS`, and
`CRON_SECRET` as **encrypted** env vars in Vercel's project settings.

## 4. Deploy

```bash
vercel link      # first time only — links this repo to a Vercel project
vercel deploy --prod
```

`vercel.json` handles the rest:
- Rewrites `/sandbox/*`, `/health`, `/admin/*` to `/api/...` so the UI
  (`public/app.js`) keeps calling the same paths it does in local dev — no UI
  changes needed.
- Schedules `api/cron/cleanup.ts` to run every minute (`cleanupExpired()`
  only — this branch does not run `syncActive()` on a schedule; workload
  status freshness comes entirely from `getSubmissionReport`'s own
  sync-on-read, gated by a 10s staleness window in
  `SandboxService.syncStatus()`).

Vercel serves `public/` natively for `/` and `/ui/*` — no rewrite needed
there, and no conflict with the `/api/*`-scoped catch-all function.

## 5. Verify

```bash
curl https://<your-deployment>/health
curl -H "authorization: Bearer <a real key from SANDBOX_API_KEYS>" \
  https://<your-deployment>/sandbox/workloads
```

Then the real proof-of-life: submit a workload through the deployed UI (or
`POST /sandbox/workloads`) and confirm it reaches `succeeded` — this is the
same AWS Batch smoke path used everywhere else in this project, now running
through Vercel's functions and Supabase's storage instead of a laptop.

## Local development on this branch

`npm run server` still works exactly as before — set `DATABASE_URL` to use
Postgres locally too (a local/docker Postgres, or a Supabase dev project),
or leave it unset to fall back to the in-memory store used by tests. The
`setInterval` polling/cleanup loops in `src/api/server.ts` are for this local
path only; they do not run in the deployed Vercel functions.

To test the serverless wiring itself before deploying:

```bash
vercel login   # once, interactively
vercel dev
```
