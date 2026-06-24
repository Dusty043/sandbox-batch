# Control Plane Architecture

The control plane owns admission, policy, planning, records, and audit.

It does not directly expose AWS execution primitives to developers.

## Request flow

```text
Actor submits manifest
  -> manifest validator
  -> policy engine
  -> optional policy mutations
  -> execution planner
  -> second-stage plan authorization
  -> workload store
  -> adapter.submit(plan)
  -> audit events
```

## Main components

### Manifest validator

File: `src/domain/manifest.js`

Validates and normalizes user-facing manifests.

### Policy engine

Files:

- `src/policy/default-profile.js`
- `src/policy/engine.js`

Evaluates whether the actor/project/workload combination is allowed, denied, approval-required, or needs mutation.

### Execution planner

File: `src/planner/execution-plan.js`

Converts a policy-approved manifest into an internal plan that AWS adapters can execute later.

### Sandbox service

File: `src/sandbox-service.js`

Coordinates validation, policy, planning, persistence, audit, and adapter execution.

### Workload store

File: `src/store/in-memory-store.js`

Stores workload records. This is in-memory only for Phase 1.

### Audit store

File: `src/audit/audit-store.js`

Stores audit events. This is in-memory only for Phase 1.

### Mock adapter

File: `src/adapters/mock-adapter.js`

Pretends to submit/cancel/status workloads. This proves the adapter contract before AWS is added.

## Key boundary

The adapter receives only an execution plan.

It does not receive raw user input.

That matters because Phase 2 AWS adapters should be unable to accidentally run unvalidated, unapproved manifests.
