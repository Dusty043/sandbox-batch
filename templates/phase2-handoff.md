# Phase 2 Handoff

## Chosen AWS lane

Selected lane:

Rationale:

## AWS resources needed

- job queue / ECS cluster:
- compute environment / Fargate config:
- subnets:
- security groups:
- log group:
- artifact bucket:
- KMS key:

## IAM roles

Sandbox service role:

Execution role:

Task/job role:

PassRole constraints:

## Adapter contract

The Phase 2 adapter should implement:

```text
submit(plan)
cancel(providerExecutionId)
getStatus(providerExecutionId)
getLogs(providerExecutionId)
```

## Required behavior

- [ ] accepts the existing `ExecutionPlan` shape
- [ ] preserves required tags
- [ ] returns provider execution ID
- [ ] maps provider statuses to sandbox statuses
- [ ] cancels provider execution
- [ ] exposes logs through the sandbox service
- [ ] does not accept raw manifests

## Guardrails

Global concurrency cap:

Per-project cap:

Per-actor cap:

Max runtime:

Max TTL:

Artifact retention:

## Dogfood workloads

1.
2.
3.
