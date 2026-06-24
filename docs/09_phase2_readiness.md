# Phase 2 Readiness Checklist

Phase 2 should wire one real AWS lane.

Do not start Phase 2 until these are settled.

## Control plane readiness

- [ ] Manifest fields are accepted by platform/security reviewers
- [ ] Policy default profile is accepted for internal dogfood
- [ ] Deny/approval/mutation behavior is understandable to devs
- [ ] Execution plan contains all fields needed by the AWS adapter
- [ ] Required tags are final enough for cost/audit/cleanup
- [ ] Workload states are acceptable
- [ ] Audit event names are acceptable

## AWS lane decision

Pick one:

- [ ] AWS Batch first
- [ ] ECS/Fargate RunTask first

Recommended default for job-runner MVP:

```text
AWS Batch first if the dominant workload is async jobs/evals/batch scripts.
ECS RunTask first if the company already has ECS/Fargate conventions and wants fastest wiring.
```

## IAM boundary

Before Phase 2, define:

- [ ] sandbox service role
- [ ] execution role
- [ ] task/job role
- [ ] allowed ECR repos
- [ ] allowed log groups
- [ ] allowed artifact bucket/prefixes
- [ ] required tag conditions where practical

## Runtime resources

Define:

- [ ] job queue or ECS cluster
- [ ] compute environment or Fargate capacity approach
- [ ] subnets
- [ ] security groups
- [ ] CloudWatch log group
- [ ] S3 artifact bucket
- [ ] KMS key if needed

## Guardrails

Define:

- [ ] global max vCPU/concurrency
- [ ] per-project active workload limit
- [ ] per-actor active workload limit
- [ ] max queued jobs
- [ ] max runtime
- [ ] TTL cleanup schedule
- [ ] artifact retention lifecycle

## Phase 2 exit criteria

Phase 2 is complete when:

- one approved ECR image runs through the real AWS lane
- the sandbox service records the provider execution ID
- cancel works
- status sync works
- CloudWatch logs are accessible through the service
- tags appear on created AWS resources where supported
- TTL cleanup cancels expired active work
- no developer needs raw AWS execution permissions
