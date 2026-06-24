# Sandbox Workload Lifecycle

## Core Invariant

```
The sandbox service owns lifecycle state.
The runtime adapter reports provider state.
The sync layer translates provider state into sandbox state.
Audit records every externally meaningful transition.
```

Nothing above the adapter layer should care whether the runtime is mock or AWS.
The service, policy engine, and HTTP routes are identical in both cases.

---

## Status Graph

### States

| Status | Meaning |
|---|---|
| `planned` | Execution plan built, not yet sent to provider |
| `submitted` | Accepted by provider, queued or initializing |
| `running` | Container is actively executing |
| `succeeded` | Workload completed successfully |
| `failed` | Workload terminated with an error |
| `cancelled` | Cancelled by user or system |
| `expired` | TTL elapsed before natural completion |
| `policy_denied` | Rejected at policy evaluation (terminal, never submitted) |
| `pending_approval` | Requires human approval before submission |
| `policy_mutation_required` | Policy patched the manifest but auto-apply was disabled |

### Valid Transitions

```
planned ──────────────────────────────────────────► submitted
                                                        │
                                              syncStatus │
                                                        ▼
                                                     running
                                                    /       \
                                         syncStatus/         \syncStatus
                                                  /           \
                                            succeeded        failed
                                              (terminal)   (terminal)

submitted ──► cancelled   (cancel())
running   ──► cancelled   (cancel())

planned   ──► expired     (cleanupExpired())   *documented, hard to reach in tests
submitted ──► expired     (cleanupExpired())
running   ──► expired     (cleanupExpired())
```

All expired, cancelled, succeeded, and failed states are **terminal** — no further transitions occur.

`policy_denied`, `pending_approval`, and `policy_mutation_required` are set at submission time before any provider call and are also terminal.

---

## Adapter Interface Contract

Every runtime adapter must implement this interface. The contract constrains inputs and outputs only — not the number of internal provider API calls made.

```js
class SandboxAdapter {
  // Submit a workload to the provider.
  // May perform multiple provider calls internally
  // (e.g. AWS Batch: RegisterJobDefinition + SubmitJob).
  async submit(plan)
  // → { providerExecutionId: string, status: string }

  // Cancel a running workload.
  // Must not throw if the providerExecutionId is unknown or already terminal.
  async cancel(providerExecutionId)
  // → void

  // Return the provider's current status for a workload.
  // Must return "unknown" (not throw) if providerExecutionId is not recognized.
  async getStatus(providerExecutionId)
  // → "running" | "succeeded" | "failed" | "cancelled" | "unknown"

  // Return log lines for a workload.
  // Must return [] (not throw) if providerExecutionId is not recognized.
  async getLogs(providerExecutionId)
  // → string[]
}
```

### AWS Batch two-call note

`AwsBatchAdapter.submit(plan)` will internally call:
1. `RegisterJobDefinition` — derives a job definition from `plan.imageUri`, `plan.command`, `plan.resources`, and `plan.environment`. The execution plan deliberately does not include a job-definition ARN; this is adapter-internal.
2. `SubmitJob` — submits the job to `plan.queueName` with the registered definition.

The mock adapter performs a single in-memory operation. This is the only behavioral difference between the two adapters at the `submit()` boundary.

---

## Provider → Sandbox Status Mapping

`mapProviderStatus()` in `sandbox-service.js` translates provider-specific statuses into the five sandbox statuses used in `syncStatus()`.

| Provider status | Sandbox status | Notes |
|---|---|---|
| `SUBMITTED` | `submitted` | AWS Batch: accepted, not yet scheduled |
| `PENDING` | `submitted` | AWS Batch: waiting for compute capacity |
| `RUNNABLE` | `submitted` | AWS Batch: ready, waiting for slot |
| `STARTING` | `running` | AWS Batch: container pulling/starting |
| `RUNNING` | `running` | AWS Batch: container executing |
| `running` | `running` | Mock adapter (lowercase) |
| `SUCCEEDED` | `succeeded` | |
| `succeeded` | `succeeded` | Mock adapter (lowercase) |
| `FAILED` | `failed` | |
| `failed` | `failed` | Mock adapter (lowercase) |
| `CANCELLED` | `cancelled` | |
| `cancelled` | `cancelled` | Mock adapter (lowercase) |
| `unknown` / anything else | `submitted` | Safe default; re-syncs on next poll |

---

## Execution Plan Shape

`buildExecutionPlan()` produces the object passed to `adapter.submit()`. This is the service↔adapter contract.

```js
{
  workloadId: string,          // "sw_<16 hex chars>"
  lane: string,                // "aws-batch" | "ecs-fargate-service" | ...
  queueName: string,           // e.g. "sandbox-dev-small"
  imageUri: string,            // from manifest.spec.image.uri
  command: string[],           // from manifest.spec.command (default [])
  resources: {
    preset: string,            // "tiny" | "small" | "medium" | "large"
    vcpus: number,
    cpuUnits: number,          // ECS task definition unit
    memoryMiB: number
  },
  environment: {               // merged: manifest env + injected vars
    SANDBOX_WORKLOAD_ID: string,
    SANDBOX_PROJECT: string,
    SANDBOX_OWNER: string,
    SANDBOX_ARTIFACT_BUCKET: string,
    SANDBOX_ARTIFACT_PREFIX: string,
    ...manifestEnvVars
  },
  secrets: SecretRef[],        // from manifest.spec.secrets
  network: {
    exposure: string,          // "none" | "private" | "public"
    ports: number[],
    subnetSelector: string,    // "sandbox-isolated" | "sandbox-private"
    securityGroupSelector: string,
    assignPublicIp: false      // always false in Phase 1
  },
  logs: {
    logGroup: string,          // "/sandbox/workloads"
    logStreamPrefix: string,   // workloadId
    retentionDays: number
  },
  artifacts: {
    bucket: string,
    prefix: string,            // "<project>/<workloadId>/"
    collectPaths: string[],
    retentionDays: number
  },
  lifecycle: {
    ttlHours: number,
    maxRuntimeMinutes: number,
    retryAttempts: number,
    timeoutSeconds: number,
    expiresAt: string          // ISO 8601, = now + ttlHours
  },
  tags: {                      // Required for all provider resources
    ManagedBy: "sandbox-execution-layer",
    SandboxWorkloadId: string,
    Owner: string,
    Project: string,
    Actor: string,
    ActorTeam: string,
    ProjectOwnerTeam: string,
    ExecutionLane: string,
    Queue: string,
    TTL: string                // ISO 8601 expiresAt
  }
}
```

---

## Audit Event Mapping

Every externally meaningful state transition emits an audit event via `auditStore.append()`. Events are append-only and ordered by insertion.

| Trigger | Audit event type |
|---|---|
| `submit()` called | `SANDBOX_WORKLOAD_SUBMITTED` |
| Manifest fails validation | `SANDBOX_MANIFEST_INVALID` |
| Policy evaluated | `SANDBOX_POLICY_EVALUATED` |
| Policy applied mutations | `SANDBOX_POLICY_MUTATED_MANIFEST` |
| Policy re-evaluated after mutation | `SANDBOX_POLICY_REEVALUATED` |
| Policy denied | `SANDBOX_POLICY_DENIED` |
| Approval required | `SANDBOX_APPROVAL_REQUIRED` |
| Mutation required (auto-apply off) | `SANDBOX_MUTATION_REQUIRED` |
| Execution plan built, approved | `SANDBOX_EXECUTION_PLANNED` |
| Execution plan denied | `SANDBOX_EXECUTION_PLAN_DENIED` |
| Adapter accepted submission | `SANDBOX_WORKLOAD_PROVIDER_SUBMITTED` |
| `syncStatus()` detects status change | `SANDBOX_WORKLOAD_STATUS_SYNCED` |
| `cancel()` completes | `SANDBOX_WORKLOAD_CANCELLED` |
| `cleanupExpired()` marks expired | `SANDBOX_WORKLOAD_EXPIRED` |

`syncStatus()` only emits `SANDBOX_WORKLOAD_STATUS_SYNCED` when the sandbox status actually changes. If the provider reports the same status as the current record, no event is emitted (no-op).

---

## Resource Presets

| Preset | vCPUs | CPU units | Memory (MiB) | Queue |
|---|---|---|---|---|
| `tiny` | 0.25 | 256 | 512 | `sandbox-dev-tiny` |
| `small` | 0.5 | 512 | 1024 | `sandbox-dev-small` |
| `medium` | 1 | 1024 | 2048 | `sandbox-dev-medium` |
| `large` | 2 | 2048 | 4096 | `sandbox-dev-large` |

`large` is hard-denied in Phase 1. `medium` requires approval.

---

## Phase 2 Considerations

- **`AwsBatchAdapter`** implements the adapter interface above. All service and policy logic is unchanged.
- Add `mapProviderStatus` cases if AWS Batch introduces new statuses.
- The `syncActive()` polling loop already calls `syncStatus()` per workload — the real adapter's `getStatus()` replaces the mock's in-memory lookup.
- Transition guards (preventing illegal state transitions at the service layer) are deferred to Phase 2 — Phase 1 documents observed behavior only.
