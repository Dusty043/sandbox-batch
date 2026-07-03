# Deploying the control plane to a single EC2 instance

Track A of the two parallel deployment options (see the other: [docs/deploy](.) will
gain a `vercel-supabase.md` on the `deploy-vercel-supabase` branch). This one needs
almost no application code — it's `npm run server` on an always-on box instead of a
laptop. In-memory state is an accepted tradeoff at pilot scale: a restart loses
workload/audit history, so keep restarts rare and deliberate.

## 1. IAM instance role

Create a role for the instance to assume — **do not** attach a static IAM user's
access keys. Scope it like `dustin-sandbox-submitter` (submit + read logs), not
like the broad `dustin.simple` personal user:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "batch:SubmitJob",
        "batch:RegisterJobDefinition",
        "batch:DescribeJobs",
        "batch:TerminateJob"
      ],
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": ["logs:GetLogEvents", "logs:DescribeLogStreams"],
      "Resource": "arn:aws:logs:*:*:log-group:/dustin-sandbox/job:*"
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": "arn:aws:s3:::simplebiz-dustin-sandbox-artifacts/*"
    },
    {
      "Effect": "Allow",
      "Action": ["ssm:GetParameter", "ssm:GetParametersByPath"],
      "Resource": "arn:aws:ssm:*:*:parameter/sandbox/*"
    },
    {
      "Effect": "Allow",
      "Action": ["kms:Decrypt"],
      "Resource": "*"
    }
  ]
}
```

Attach a trust policy for `ec2.amazonaws.com`, create an instance profile from the
role, and attach that profile at launch. `src/adapters/aws-batch-adapter.ts` already
uses the default AWS credential provider chain (region-only client construction) —
nothing in the app needs to change for this to work.

## 2. Config in SSM Parameter Store

```bash
# Secret — the API key → actor map
aws ssm put-parameter --name /sandbox/api-keys --type SecureString \
  --value '{"<key>": {"id": "dustin", "role": "developer", "team": "ai-platform"}}'

# Non-secret config, one param per env var under /sandbox/config/
aws ssm put-parameter --name /sandbox/config/SANDBOX_AWS_BATCH_JOB_QUEUE --type String --value dustin-sandbox-queue
aws ssm put-parameter --name /sandbox/config/SANDBOX_AWS_BATCH_JOB_ROLE_ARN --type String --value arn:aws:iam::134465905503:role/dustin-sandbox-batch-job-role
aws ssm put-parameter --name /sandbox/config/SANDBOX_AWS_BATCH_EXECUTION_ROLE_ARN --type String --value arn:aws:iam::134465905503:role/dustin-sandbox-batch-execution-role
aws ssm put-parameter --name /sandbox/config/SANDBOX_AWS_LOG_GROUP --type String --value /dustin-sandbox/job
aws ssm put-parameter --name /sandbox/config/SANDBOX_ARTIFACT_BUCKET --type String --value simplebiz-dustin-sandbox-artifacts
```

`deploy/bootstrap.sh` pulls all of `/sandbox/config/*` plus the `/sandbox/api-keys`
secret into the instance's `.env` file at boot.

## 3. Networking — read this before launching

This VPC (`dustin-sandbox-ce`'s subnets) has **no NAT gateway and no CloudWatch Logs
VPC endpoint** — this is the exact root cause behind the earlier Fargate networking
incident (see `docs/incidents/aws-batch-networking-postmortem.md`). The only path out
to AWS's APIs is via a public IP through the Internet Gateway.

**Launch the instance with a public IP**, in one of the existing subnets
(`subnet-09c3c3b1a4b27a3a1` or `subnet-089a0b44a91ebe6ef`), security group inbound
restricted to known CIDRs (your IP / team VPN) — not `0.0.0.0/0`.

## 4. TLS

API keys travel as Bearer tokens — plaintext over the internet is not acceptable.
Put the instance behind an ALB with an ACM certificate, or restrict access to a VPN
and accept HTTP internally for pilot stage. Don't skip this if the endpoint is
reachable from the open internet.

## 5. Launch, bootstrap, verify

```bash
# At launch, set instance user-data to deploy/bootstrap.sh with REPO_URL set:
REPO_URL=<this repo's git url>
```

Once booted, from the instance (using the instance role — no `AWS_PROFILE`):

```bash
aws batch describe-jobs --jobs <any-job-id>          # confirms Batch access
aws logs describe-log-streams --log-group-name /dustin-sandbox/job
aws s3 ls s3://simplebiz-dustin-sandbox-artifacts
```

Then run the real proof-of-life — submit a workload through the deployed UI (or
`npm run smoke:aws-batch` on the instance) and confirm it reaches `succeeded`,
over TLS, from a machine that isn't the instance itself.

## Updating

```bash
ssh into the instance, then:
bash /opt/sandbox-runtime-phase1/deploy/deploy.sh
```

`git pull`, `npm ci`, restart the systemd service. Loses in-memory state on
restart — that's expected on this branch.
