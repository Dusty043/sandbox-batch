# Onboarding — Sandbox Runtime Control Plane

Start here. This points you at the right doc for whatever you're trying to do, and gives the
30-second mental model so the rest of the codebase makes sense on first read.

## The 30-second model

A caller submits a **manifest** (what to run, how big, what network/persistence it needs). The
**policy engine** evaluates it against a **profile** and returns one of four outcomes: `allow`,
`deny`, `requires_approval`, or `mutate` (silently cap the request to policy limits and continue).
An allowed manifest becomes an **execution plan** — a fully concrete, provider-agnostic
description of the job. A pluggable **adapter** (mock, or AWS Batch) submits that plan to a real
runtime and reports back status and logs. Everything is recorded to an append-only **audit trail**.

```
manifest → policy engine → execution plan → adapter.submit() → provider
              (allow/deny/                                        │
               approval/mutate)                                    ▼
                                                          status sync + logs + audit
```

`src/sandbox-service.ts` is the orchestrator that wires all of this together — read it first.

## Where to go next

| I want to... | Go to |
|---|---|
| Run it locally, hit the API | [README.md](README.md) — quick start, `npm run server`, curl examples |
| Understand exact policy limits (TTL caps, allowed image prefixes, etc.) | [docs/03_policy_engine.md](docs/03_policy_engine.md), [src/policy/default-profile.ts](src/policy/default-profile.ts) |
| Understand the workload lifecycle (planned → submitted → running → terminal) | [docs/05_workload_state_machine.md](docs/05_workload_state_machine.md) |
| Add or change an adapter (new provider) | [docs/06_mock_adapter.md](docs/06_mock_adapter.md), [src/adapters/adapter-factory.ts](src/adapters/adapter-factory.ts) |
| Call the HTTP API | [docs/07_api_contract.md](docs/07_api_contract.md) |
| Run the real AWS Batch smoke test | [docs/incidents/aws-batch-networking-postmortem.md](docs/incidents/aws-batch-networking-postmortem.md) — also documents a live networking bug and its fix, worth reading before you touch the AWS Batch adapter |
| See every file at a glance | [FILE_INDEX.md](FILE_INDEX.md) |
| Check what's required before wiring more of AWS in | [docs/09_phase2_readiness.md](docs/09_phase2_readiness.md) |

## Core files, in the order you'll actually touch them

1. **[src/types.ts](src/types.ts)** — every shape in the system (`Manifest`, `ExecutionPlan`, `WorkloadRecord`, `SandboxAdapter` interface). Read this before anything else; nothing else makes sense without it.
2. **[src/domain/manifest.ts](src/domain/manifest.ts)** — validates and normalizes a raw manifest before policy sees it.
3. **[src/policy/engine.ts](src/policy/engine.ts)** + **[default-profile.ts](src/policy/default-profile.ts)** — ten policies run in sequence (workload type, image, resource preset, network, persistence, lifecycle, retention, secrets, container safety, actor/project ownership). First `deny` wins; `mutate` patches the manifest and re-evaluates.
4. **[src/planner/execution-plan.ts](src/planner/execution-plan.ts)** — turns an allowed manifest into a concrete `ExecutionPlan` (picks a "lane" — `aws-batch`, `ecs-fargate-service`, etc. — and resource sizing).
5. **[src/sandbox-service.ts](src/sandbox-service.ts)** — orchestrates all of the above: `submit`, `cancel`, `syncStatus`, `getLogs`, `getAudit`, `cleanupExpired`.
6. **[src/adapters/](src/adapters/)** — `mock-adapter.ts` for local dev/tests, `aws-batch-adapter.ts` for real Fargate jobs, `adapter-factory.ts` picks between them via `SANDBOX_ADAPTER` env var.
7. **[src/api/server.ts](src/api/server.ts)** — the HTTP surface over `SandboxService`, plus optional background polling/cleanup loops.

## Current state (Phase 1)

Everything is in-memory (`InMemoryWorkloadStore`, `InMemoryAuditStore`) — restart the process and
all workload history is gone. That's expected for Phase 1; see
[docs/09_phase2_readiness.md](docs/09_phase2_readiness.md) for what changes before this can hold
real traffic (persistent store, real secrets manager, etc.).

Two adapters exist: `mock` (default, used by the test suite) and `aws-batch` (real AWS, used by
the smoke test). AWS Batch jobs run on Fargate with `assignPublicIp: ENABLED` — required because
the compute environment's subnets have no NAT gateway or CloudWatch Logs VPC endpoint (see the
incident doc above if you're wondering why).

## Tests

```bash
npm test    # node's native test runner, tests/*.test.ts, no mocks needed — MockSandboxAdapter is real code, not a stub
```
