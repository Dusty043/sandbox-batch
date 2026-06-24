# File Index

## Root

- `README.md` - starting point and navigation guide
- `package.json` - Node scripts for tests, CLI, and demo server

## Docs

- `docs/00_phase1_overview.md` - goals, non-goals, and acceptance criteria
- `docs/01_control_plane_architecture.md` - component boundaries and request flow
- `docs/02_manifest_validation.md` - validation and normalization rules
- `docs/03_policy_engine.md` - policy planes, outcomes, and default rules
- `docs/04_execution_planner.md` - manifest to execution plan mapping
- `docs/05_workload_state_machine.md` - workload lifecycle states
- `docs/06_mock_adapter.md` - how the fake runtime works
- `docs/07_api_contract.md` - demo API routes and request/response examples
- `docs/08_testing_and_demo.md` - local test and demo commands
- `docs/09_phase2_readiness.md` - checklist before wiring AWS

## Code

- `src/domain/manifest.js` - manifest validation and normalization
- `src/policy/default-profile.js` - default policy limits and allowlists
- `src/policy/engine.js` - policy evaluator and patch handling
- `src/planner/execution-plan.js` - planner and plan authorization
- `src/sandbox-service.js` - main orchestration service
- `src/adapters/mock-adapter.js` - mock runtime adapter
- `src/store/in-memory-store.js` - in-memory workload store
- `src/audit/audit-store.js` - in-memory audit event store
- `src/api/server.js` - demo HTTP API
- `src/cli.js` - demo CLI
- `src/index.js` - exports for library-style usage

## Examples

- `examples/workloads/small-job.json` - happy-path self-serve job
- `examples/workloads/private-network-approval.json` - requires approval
- `examples/workloads/denied-public-network.json` - denied request
- `examples/workloads/mutated-ttl.json` - policy mutation example
- `examples/context/default-actor.json` - sample developer actor
- `examples/context/default-project.json` - sample project context
- `examples/api-submit-small-job.json` - full API payload

## Tests

- `tests/manifest.test.js`
- `tests/policy.test.js`
- `tests/planner.test.js`
- `tests/service.test.js`

## Diagrams

- `diagrams/control-plane-flow.mmd`
- `diagrams/state-machine.mmd`

## Templates

- `templates/phase1-review-notes.md`
- `templates/phase2-handoff.md`
