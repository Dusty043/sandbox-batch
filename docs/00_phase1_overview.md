# Phase 1 Overview

Phase 1 converts the Phase 0 plan into a runnable control-plane prototype.

The point is to prove the platform shape before any AWS lane is wired.

## Goal

Build a no-AWS sandbox control plane that can:

1. accept a workload manifest
2. validate and normalize it
3. evaluate policy
4. generate an internal execution plan
5. run the plan through a mock adapter
6. create workload records
7. emit audit events
8. expose a small API/CLI for demo and testing

## Non-goals

Phase 1 does not include:

- real AWS Batch submission
- real ECS RunTask submission
- IAM policies
- CloudWatch Logs
- S3 artifacts
- persistent database
- approval workflow UI
- production authn/authz

## Why this phase matters

This phase should answer:

- Is the manifest contract workable?
- Are policy decisions explainable enough?
- Can denied and approval-required requests be represented cleanly?
- Does the execution plan contain what AWS adapters will need later?
- Is the adapter boundary clean enough to swap mock execution for AWS?
- Are audit events and workload state transitions clear?

## Acceptance criteria

Phase 1 is complete when:

- valid manifests are normalized
- invalid manifests return path-specific errors
- safe job workloads are allowed
- risky workloads become approval-required or denied
- policy mutations can cap TTL/runtime/retention/retries
- execution plans include lane, queue, image, command, resources, env, network, logs, artifacts, lifecycle, and tags
- second-stage plan authorization prevents unsafe resolved plans
- workload records are persisted in a store
- audit events are emitted for major transitions
- mock adapter can submit, cancel, report status, and return logs
- demo API and CLI can exercise the flow
- tests cover the important cases

## Done in this pack

This pack includes all of the above using in-memory storage and a mock adapter.

Run:

```bash
npm test
```

Expected result: all tests pass.
