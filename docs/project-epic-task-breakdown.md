# Sandbox Runtime Project Breakdown

> Sizing model: task points use the Fibonacci scale `1, 2, 3, 5, 8, 13`.
> Epic and project totals are sums of task points; they are not estimated
> independently. `8` and `13` point tasks are split candidates before sprint
> commitment.

## History trace

The repository history shows one Phase 1 product delivered through parallel
deployment tracks:

| Date | Commit | Capability | Epic |
|---|---|---|---|
| 2026-06-24 | `ccdbf9b` | Initial sandbox runtime control plane | E1 |
| 2026-06-24 | `1032da6` | Repository cleanup and ignore rules | E1 |
| 2026-06-24 | `5748abd` | JavaScript-to-TypeScript migration | E2 |
| 2026-06-24 | `e487496` | API-key authentication | E2 |
| 2026-06-24 | `5866732`, `2420923`, `41037eb` | TypeScript and API QA fixes | E2 |
| 2026-07-03 | `fd54a93` | AWS Batch networking fix, smoke container, onboarding | E3 |
| 2026-07-03 | `cd57e2b` | Submission report and operator web UI | E4 |
| 2026-07-03 | `854e8fd` | Human approval, trusted-team auto-approval, CI | E4 |
| 2026-07-04 | `a724f8f` | EC2/systemd deployment track | E5 |
| 2026-07-04 | `26dd5bc` | Postgres stores and sync-on-read | E6 |
| 2026-07-04 | `e69d862` | Vercel serverless wrapping and cron cleanup | E6 |

The two deployment tracks are alternatives under evaluation, not two
production decisions. The Phase 2 readiness document remains the source for
the unresolved AWS-lane and operational prerequisites.

## Epic summary

| Epic | Scope | Status | Task SP |
|---|---|---:|---:|
| E1 | Control plane foundation | Done | 39 |
| E2 | Type safety, authentication, and QA | Done | 16 |
| E3 | AWS Batch execution lane | Done for Phase 1 | 21 |
| E4 | Operator workflow and approval UX | Done for Phase 1 | 18 |
| E5 | EC2/systemd deployment option | Delivered option | 13 |
| E6 | Vercel/Supabase deployment option | Delivered option | 21 |
| E7 | Phase 2 production hardening | Backlog | 53 |
| **Total** |  |  | **181** |

Delivered work totals **128 SP**. The remaining Phase 2 backlog totals **53
SP** and must be re-estimated after the AWS lane and control-plane contracts
are approved.

## E1 — Control plane foundation (39 SP, done)

- [x] Define and validate the `sandbox/v1` workload manifest, defaults, and normalization — **5 SP**
- [x] Implement policy outcomes: allow, deny, approval, mutation, limits, and secret scanning — **8 SP**
- [x] Build the execution planner, resource presets, lane selection, and required tags — **5 SP**
- [x] Implement workload lifecycle, transition guards, TTL expiry, workload store, and audit store — **8 SP**
- [x] Implement the mock adapter, CLI flows, and local demo fixtures — **3 SP**
- [x] Expose health, submit, list, status, cancel, logs, audit, cleanup, and mock-control API paths — **5 SP**
- [x] Add architecture, contract, state-machine, testing, and onboarding documentation — **5 SP**

## E2 — Type safety, authentication, and QA (16 SP, done)

- [x] Port runtime, adapter, planner, policy, service, and tests from JavaScript to TypeScript — **5 SP**
- [x] Add API-key authentication and malformed configuration validation — **5 SP**
- [x] Close status-filter, mixed-state, and unsupported-method defects with regression tests — **3 SP**
- [x] Add CI and keep the typecheck/test baseline green — **3 SP**

## E3 — AWS Batch execution lane (21 SP, done for Phase 1)

- [x] Implement the AWS Batch adapter against the shared adapter contract — **8 SP**
- [x] Wire job-definition registration, submission, cancellation, status mapping, and CloudWatch log retrieval — **5 SP**
- [x] Add smoke workload/container fixtures and operator onboarding for real execution — **5 SP**
- [x] Fix public-IP/network initialization configuration and document the failure path — **3 SP**

## E4 — Operator workflow and approval UX (18 SP, done for Phase 1)

- [x] Add submission report aggregation for workload, audit, provider, and log state — **5 SP**
- [x] Build the submit/track/operations web UI and static serving path — **8 SP**
- [x] Add human approval action, trusted-team auto-approval, and regression coverage — **5 SP**

## E5 — EC2/systemd deployment option (13 SP, delivered option)

- [x] Add EC2 bootstrap and deployment scripts — **5 SP**
- [x] Add systemd service definition and runtime environment wiring — **3 SP**
- [x] Document the EC2 deployment and verification flow — **5 SP**

## E6 — Vercel/Supabase deployment option (21 SP, delivered option)

- [x] Add Postgres-backed workload/audit stores and Supabase migration — **8 SP**
- [x] Replace serverless-incompatible background polling with bounded sync-on-read — **5 SP**
- [x] Extract shared request handling into the Vercel catch-all function and preserve local routing — **5 SP**
- [x] Add protected cron cleanup, rewrites, environment documentation, and deployment tests — **3 SP**

## E7 — Phase 2 production hardening (52 SP, backlog)

- [ ] Approve the manifest, policy profile, execution-plan fields, tags, states, and audit event contracts — **8 SP**
- [ ] Choose the production lane: AWS Batch or ECS/Fargate — **3 SP**
- [ ] Define IAM roles, allowed images, log groups, artifact prefixes, and tag conditions — **8 SP**
- [ ] Provision and verify the selected queue/cluster, networking, logs, artifacts, and optional KMS key — **8 SP**
- [ ] Add global, project, and actor concurrency limits plus queue and runtime guardrails — **8 SP**
- [ ] Prove one approved image end to end: provider ID, status sync, cancel, logs, tags, and TTL cleanup — **13 SP**
- [ ] Add production authentication/secret references, rate limits, log pagination, and artifact retention — **5 SP**

## Sprint sizing rule

Commit only task-level work into a sprint. Start with the team’s measured
velocity, then pull tasks from the backlog until the total fits. Do not assign
an epic a separate estimate, and split any `13 SP` task before committing it
to a sprint.

## Evidence used

- `git log --all --date=short --format='%h|%ad|%an|%s'`
- `README.md`
- `docs/00_phase1_overview.md`
- `docs/01_control_plane_architecture.md`
- `docs/05_workload_state_machine.md`
- `docs/09_phase2_readiness.md`
- `a724f8f` (EC2 deployment track)
- `docs/deploy/vercel-supabase.md`
