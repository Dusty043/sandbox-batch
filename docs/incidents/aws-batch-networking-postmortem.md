# Incident: AWS Batch smoke test — network isolation

This covers how to run the AWS Batch smoke test, the IAM identities involved, and a networking
gotcha that will bite you if the compute environment's subnets ever change.

## What the smoke test does

`npm run smoke:aws-batch` (backed by [`src/smoke/smoke-runner.ts`](src/smoke/smoke-runner.ts))
submits [`examples/workloads/smoke-job.json`](examples/workloads/smoke-job.json) as a real AWS
Batch job, polls it to a terminal state, then prints the audit trail and CloudWatch logs. It's the
only way to prove the full submit → policy → provider → status-sync path works against real AWS,
not just against the in-memory mock adapter used by the test suite.

Required env vars:

```bash
SANDBOX_ADAPTER=aws-batch
AWS_REGION=us-east-1
SANDBOX_AWS_BATCH_JOB_QUEUE=dustin-sandbox-queue
SANDBOX_AWS_BATCH_JOB_ROLE_ARN=arn:aws:iam::134465905503:role/dustin-sandbox-batch-job-role
SANDBOX_AWS_BATCH_EXECUTION_ROLE_ARN=arn:aws:iam::134465905503:role/dustin-sandbox-batch-execution-role
SANDBOX_AWS_LOG_GROUP=/dustin-sandbox/job
SANDBOX_ARTIFACT_BUCKET=simplebiz-dustin-sandbox-artifacts
```

## Two IAM identities — know which one you're using

| Profile | Purpose | Can do |
|---|---|---|
| `default` (`dustin.simple`) | Personal AWS CLI/console identity | Broad, but was found to be missing `batch:DescribeJobs`/`ListJobs`/`DescribeJobDefinitions` at debug time — check current policy before assuming it can read Batch state |
| `dustin-sandbox-submitter` | Scoped IAM user for the sandbox app | Submit jobs to `dustin-sandbox-queue`, read its CloudWatch logs (`/dustin-sandbox/job`), `DescribeJobs` — **not** `DescribeComputeEnvironments`, `iam:List*` |

The smoke script itself uses whatever the default AWS credential chain resolves to (no
`AWS_PROFILE` override in the code) — so if you run it bare, it uses `default`. If `default` lacks
`DescribeJobs`, prefix the run with `AWS_PROFILE=dustin-sandbox-submitter`.

```bash
AWS_PROFILE=dustin-sandbox-submitter \
SANDBOX_ADAPTER=aws-batch AWS_REGION=us-east-1 \
SANDBOX_AWS_BATCH_JOB_QUEUE=dustin-sandbox-queue \
SANDBOX_AWS_BATCH_JOB_ROLE_ARN=arn:aws:iam::134465905503:role/dustin-sandbox-batch-job-role \
SANDBOX_AWS_BATCH_EXECUTION_ROLE_ARN=arn:aws:iam::134465905503:role/dustin-sandbox-batch-execution-role \
SANDBOX_AWS_LOG_GROUP=/dustin-sandbox/job \
SANDBOX_ARTIFACT_BUCKET=simplebiz-dustin-sandbox-artifacts \
npm run smoke:aws-batch
```

## The networking gotcha: `ResourceInitializationError`

If the smoke test's jobs go `RUNNING → FAILED` within seconds, with **zero CloudWatch log
streams ever created**, check the job's `statusReason` first:

```bash
aws batch describe-jobs --jobs <job-id> --region us-east-1 --profile dustin-sandbox-submitter
```

If you see:

```
ResourceInitializationError: failed to validate logger args: The task cannot find the
Amazon CloudWatch log group defined in the task definition. There is a connection issue
between the task and Amazon CloudWatch. Check your network configuration. : signal: killed
```

this is **not** a missing log group or an IAM problem — it means the Fargate task couldn't reach
any AWS API at all. The `dustin-sandbox-ce` compute environment's subnets route `0.0.0.0/0`
straight to an Internet Gateway (they're technically "public" subnets), but there's no NAT gateway
attached and no CloudWatch Logs VPC endpoint. **An Internet Gateway only forwards traffic for
ENIs that have a public IP** — so a Fargate task with `assignPublicIp: DISABLED` (the default) in
that subnet is completely network-isolated, even though the route table looks fine.

Fix: [`src/adapters/aws-batch-adapter.ts`](src/adapters/aws-batch-adapter.ts) sets
`networkConfiguration: { assignPublicIp: "ENABLED" }` on the job definition's container
properties. If this ever regresses (e.g. someone "cleans up" the adapter and drops it), the
symptom will be the exact error above.

## Diagnostic path if the smoke test fails again

1. `aws batch describe-jobs --jobs <job-id> --region us-east-1 --profile dustin-sandbox-submitter`
   → read `statusReason` and `attempts[].container.reason`.
2. If it's a `ResourceInitializationError` mentioning CloudWatch/network: check
   `assignPublicIp` on the job definition, then check the compute environment's subnets for a
   NAT gateway or VPC endpoint (`aws ec2 describe-nat-gateways`,
   `aws ec2 describe-vpc-endpoints --filters Name=service-name,Values=com.amazonaws.us-east-1.logs`).
3. If it's `CannotPullContainerError`: confirm the image exists (`docker manifest inspect <image>`)
   and that the execution role can reach the registry.
4. Check CloudWatch Logs directly for the job's log stream, independent of Batch permissions:
   `aws logs describe-log-streams --log-group-name /dustin-sandbox/job --profile dustin-sandbox-submitter`.

## Known minor issue (not yet fixed)

The workload container prints `project=unknown` and `image=unknown` even on success — the
execution plan's environment map likely uses different key names than
[`examples/container/workload.py`](examples/container/workload.py) reads
(`SANDBOX_PROJECT_ID`, `SANDBOX_IMAGE_URI`). Doesn't affect job success/failure; cosmetic only.
