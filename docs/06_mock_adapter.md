# Mock Adapter

The mock adapter proves the adapter interface without using AWS.

File: `src/adapters/mock-adapter.js`

## Methods

```text
submit(plan)
cancel(providerExecutionId)
getStatus(providerExecutionId)
getLogs(providerExecutionId)
markSucceeded(providerExecutionId)
markFailed(providerExecutionId, reason)
```

## What submit does

`submit(plan)` creates an in-memory execution record and returns:

```json
{
  "providerExecutionId": "mock:sw_...",
  "status": "submitted"
}
```

Internally, the mock execution status starts as `running` so status sync can map it into the workload state machine.

## Why this matters

The future AWS Batch adapter should implement the same conceptual shape:

```text
submit execution plan
cancel provider execution
read provider status
read logs
```

Phase 2 should replace only the adapter, not rewrite policy/planning/service orchestration.
