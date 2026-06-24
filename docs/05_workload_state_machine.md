# Workload State Machine

Phase 1 stores workload records for all request outcomes, including denied requests.

This is important for audit and product feedback.

## States

```text
policy_denied
pending_approval
policy_mutation_required
planned
submitted
running
succeeded
failed
cancelled
expired
```

## Typical happy path

```text
submitted request
  -> policy allow
  -> execution planned
  -> provider submitted
  -> submitted
  -> running
  -> succeeded or failed
```

## Denied path

```text
submitted request
  -> validation or policy denied
  -> policy_denied
```

## Approval path

```text
submitted request
  -> policy requires approval
  -> pending_approval
```

Approval execution is intentionally not implemented yet.

## Mutation path

By default, `SandboxService.submit` auto-applies mutations and re-evaluates policy.

```text
submitted request
  -> policy mutate
  -> manifest patched
  -> policy re-evaluated
  -> allow
  -> planned/submitted
```

If `autoApplyMutations` is false:

```text
submitted request
  -> policy mutate
  -> policy_mutation_required
```

## Expiry path

The cleanup method finds active expired workloads and marks them expired:

```text
submitted/running/planned
  -> expiresAt reached
  -> adapter.cancel
  -> expired
```

In Phase 2, this becomes a scheduled cleanup worker.
