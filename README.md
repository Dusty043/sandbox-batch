# Sandbox Runtime — Control Plane

A production-wired sandbox workload control plane. Accepts workload manifests, evaluates them against policy, generates execution plans, and submits them to a pluggable runtime adapter. Ships with a fully-functional AWS Batch adapter and a mock adapter for local development.

## What's here

| Layer | File(s) |
|-------|---------|
| Manifest validation + normalization | [src/domain/manifest.js](src/domain/manifest.js) |
| Policy engine (deny / requires_approval / mutate / allow) | [src/policy/engine.js](src/policy/engine.js), [src/policy/default-profile.js](src/policy/default-profile.js) |
| Execution planner + config hydration | [src/planner/execution-plan.js](src/planner/execution-plan.js), [src/planner/plan-hydrator.js](src/planner/plan-hydrator.js) |
| Workload service (full lifecycle) | [src/sandbox-service.js](src/sandbox-service.js) |
| Mock adapter (local dev / CI) | [src/adapters/mock-adapter.js](src/adapters/mock-adapter.js) |
| AWS Batch adapter | [src/adapters/aws-batch-adapter.js](src/adapters/aws-batch-adapter.js) |
| Adapter factory + env config | [src/adapters/adapter-factory.js](src/adapters/adapter-factory.js) |
| In-memory stores (workload + audit) | [src/store/](src/store/), [src/audit/](src/audit/) |
| HTTP API | [src/api/server.js](src/api/server.js) |
| CLI | [src/cli.js](src/cli.js) |
| AWS Batch smoke runner | [src/smoke/smoke-runner.js](src/smoke/smoke-runner.js) |

## Quick start

Requires Node.js 20+.

```bash
npm install
npm test
```

Run a policy dry-run against the sample manifest:

```bash
npm run dry-run
```

Submit a workload through the mock adapter:

```bash
npm run submit
```

Start the API server (mock adapter, port 8787):

```bash
npm run server
```

Then in another shell:

```bash
# Health check
curl http://localhost:8787/health

# Submit a workload
curl -s -X POST http://localhost:8787/sandbox/workloads \
  -H 'content-type: application/json' \
  -d '{"manifest": '"$(cat examples/workloads/small-job.json)"'}'
```

## API endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/health` | Health check |
| POST | `/sandbox/workloads` | Submit a workload manifest |
| GET | `/sandbox/workloads` | List all workloads |
| GET | `/sandbox/workloads/:id` | Get a specific workload |
| POST | `/sandbox/workloads/:id/sync` | Sync status from the provider |
| POST | `/sandbox/workloads/:id/cancel` | Cancel a workload |
| GET | `/sandbox/workloads/:id/audit` | Audit trail |
| GET | `/sandbox/workloads/:id/logs` | Container logs |
| POST | `/admin/cleanup` | Expire TTL-exceeded workloads |
| POST | `/sandbox/workloads/:id/mock/succeed` | Force succeed (mock adapter only) |
| POST | `/sandbox/workloads/:id/mock/fail` | Force fail (mock adapter only) |

Submit responses use HTTP 202 for accepted workloads, 400 for invalid manifests, and 200 for policy outcomes (deny, requires_approval).

## Workload lifecycle

```
submitted → running → succeeded
                    → failed
         → cancelled (any non-terminal state)
         → expired   (TTL exceeded)
policy_denied       (blocked before submission)
```

Terminal states (`succeeded`, `failed`, `cancelled`, `expired`, `policy_denied`) are immutable — provider sync calls are no-ops once a workload reaches one.

## Policy

Policy is evaluated against a profile before any workload reaches a provider. The default profile (`src/policy/default-profile.js`) enforces:

- **Image prefix allowlist** — only images from approved registries (company ECR + `public.ecr.aws/` for smoke/public base images)
- **Self-serve vs. approval** — `tiny`/`small` resources, `none` network, `ephemeral`/`artifact` persistence are self-serve; `medium` resources and `private` network require approval
- **Hard denies** — `public` network, `large` resources, `service`/`scheduled`/`crashbox` workload types, privileged containers, host mounts
- **Lifecycle caps** — TTL capped at 24h self-serve (168h absolute); runtime capped at 4h self-serve (24h absolute)
- **Secret scanning** — env vars matching secret key patterns or known secret value prefixes are denied

Policy results: `allow` → proceeds to provider. `mutate` → TTL/retention patched down and re-evaluated. `requires_approval` → workload parked pending human review. `deny` → workload created in `policy_denied` state, never submitted.

## AWS Batch adapter

Set `SANDBOX_ADAPTER=aws-batch` to switch from the mock adapter. Required env vars:

```
SANDBOX_ADAPTER=aws-batch
AWS_REGION=ap-southeast-1
SANDBOX_AWS_BATCH_JOB_QUEUE=arn:aws:batch:...
SANDBOX_AWS_BATCH_JOB_ROLE_ARN=arn:aws:iam::...
SANDBOX_AWS_BATCH_EXECUTION_ROLE_ARN=arn:aws:iam::...
SANDBOX_AWS_LOG_GROUP=/sandbox/workloads
SANDBOX_ARTIFACT_BUCKET=company-sandbox-artifacts
```

The adapter registers a job definition per workload, submits the job, and reconstructs container logs via `DescribeJobs` → CloudWatch `GetLogEvents`.

## Smoke test (AWS Batch)

Proves a real job through the full product path — submit, poll, terminal state, log retrieval:

```bash
SANDBOX_ADAPTER=aws-batch \
AWS_REGION=... \
SANDBOX_AWS_BATCH_JOB_QUEUE=... \
SANDBOX_AWS_BATCH_JOB_ROLE_ARN=... \
SANDBOX_AWS_BATCH_EXECUTION_ROLE_ARN=... \
SANDBOX_AWS_LOG_GROUP=... \
SANDBOX_ARTIFACT_BUCKET=... \
npm run smoke:aws-batch
```

Exit 0 = workload reached `succeeded`. Exit 1 = failure or timeout (10 min).

## Tests

158 tests, all in [tests/](tests/) using Node's built-in test runner.

```bash
npm test
```

Key test files:

| File | What it covers |
|------|---------------|
| `manifest.test.js` | Validation, normalization, edge cases |
| `policy.test.js` | Allow, deny, mutate, approval, actor isolation |
| `service.test.js` | Full lifecycle, audit events |
| `lifecycle.test.js` | Expiry, cleanup |
| `status-transitions.test.js` | State machine transitions |
| `transition-guards.test.js` | Terminal state immutability |
| `adapter-contract.test.js` | Adapter interface contract (mock + AWS Batch) |
| `adapter-factory.test.js` | Config guardrails |
| `plan-hydration.test.js` | Config hydration from env |
| `server.test.js` | All HTTP endpoints including error handling |

## What's intentionally deferred

- **Persistent storage** — in-memory only; process restarts lose state. DynamoDB/RDS is the Phase 2 unlock.
- **API authentication** — server uses a hardcoded `DEV_ACTOR`. Multi-tenant auth is Phase 2.
- **Approval workflow** — `requires_approval` workloads park in `pending_approval` with no approver mechanism yet.
- **Secret references** — policy flags secret env vars but the secret injection pipeline is Phase 2.
- **CloudWatch log pagination** — `nextToken` not handled; very large log streams are truncated.
- **Rate limiting** — no per-actor or per-project limits on the HTTP API.

## Stable contracts (Phase 2 should not break these)

- Manifest schema (`sandbox/v1`)
- Policy result shape (`result`, `reasons`, `patches`)
- Execution plan shape
- Workload state machine transitions
- Audit event types
- Adapter interface (`submit`, `cancel`, `getStatus`, `getLogs`)
