# Adapter Environment Variables

## Adapter selection

| Variable | Values | Default |
|---|---|---|
| `SANDBOX_ADAPTER` | `mock`, `aws-batch` | `mock` |

The default is always `mock`. Real AWS execution requires explicit opt-in.

```bash
# Use mock (default — no other vars needed)
node src/api/server.js

# Use AWS Batch
SANDBOX_ADAPTER=aws-batch \
  AWS_REGION=ap-southeast-1 \
  SANDBOX_AWS_BATCH_JOB_QUEUE=sandbox-dev-small \
  ... \
  node src/api/server.js
```

---

## Required variables for `aws-batch`

All six variables below must be set. The server refuses to start with a clear error
listing whichever are missing.

| Variable | Purpose |
|---|---|
| `AWS_REGION` | AWS region for all API calls (Batch + CloudWatch Logs) |
| `SANDBOX_AWS_BATCH_JOB_QUEUE` | Batch job queue name (e.g. `sandbox-dev-small`) |
| `SANDBOX_AWS_BATCH_JOB_ROLE_ARN` | IAM role ARN granted to the container at runtime |
| `SANDBOX_AWS_BATCH_EXECUTION_ROLE_ARN` | IAM role ARN for ECS task execution (log/secret access) |
| `SANDBOX_AWS_LOG_GROUP` | CloudWatch log group for workload logs (e.g. `/sandbox/workloads`) |
| `SANDBOX_ARTIFACT_BUCKET` | S3 bucket for workload output artifacts |

### Phase 2B status

`SANDBOX_AWS_BATCH_JOB_ROLE_ARN`, `SANDBOX_AWS_BATCH_EXECUTION_ROLE_ARN`,
`SANDBOX_AWS_LOG_GROUP`, and `SANDBOX_ARTIFACT_BUCKET` are validated at startup
but not yet injected into the execution plan. They will be consumed in Phase 2C
when `buildExecutionPlan` and `AwsBatchAdapter` are wired to read from config.

---

## Mock controls

Mock controls (`POST /sandbox/workloads/{id}/mock/succeed|fail`) are automatically
disabled when `SANDBOX_ADAPTER=aws-batch`. They are only available with the mock
adapter.

To explicitly disable mock controls while keeping the mock adapter:

```bash
MOCK_CONTROLS_ENABLED=false node src/api/server.js
```

---

## Example `.env` for local AWS Batch development

```bash
SANDBOX_ADAPTER=aws-batch
AWS_REGION=ap-southeast-1
SANDBOX_AWS_BATCH_JOB_QUEUE=sandbox-dev-small
SANDBOX_AWS_BATCH_JOB_ROLE_ARN=arn:aws:iam::123456789012:role/sandbox-job-role
SANDBOX_AWS_BATCH_EXECUTION_ROLE_ARN=arn:aws:iam::123456789012:role/sandbox-exec-role
SANDBOX_AWS_LOG_GROUP=/sandbox/workloads
SANDBOX_ARTIFACT_BUCKET=my-company-sandbox-artifacts
```

---

## Guardrail: no accidental AWS calls from tests or default npm scripts

The default npm scripts (`npm test`, `npm run dry-run`, `npm run submit`) do not
set `SANDBOX_ADAPTER`, so they always use the mock adapter. No AWS credentials
are required or used in normal development or CI.

AWS calls only occur when:
1. `SANDBOX_ADAPTER=aws-batch` is explicitly set in the environment, AND
2. All six required variables are present, AND
3. Valid AWS credentials are available (`AWS_ACCESS_KEY_ID` / role / instance profile)
