# Execution Planner

The planner converts a policy-approved manifest into an internal execution plan.

The execution plan is what AWS adapters will receive in Phase 2.

## Why separate manifest and plan?

The manifest is developer-facing.

The execution plan is platform-facing.

This separation keeps AWS details out of the user contract and makes it possible to enforce a second authorization check on the resolved infrastructure shape.

## Lane selection

Phase 1 lane selection is forward-compatible:

```text
job       -> aws-batch
service   -> ecs-fargate-service
scheduled -> eventbridge-scheduler
crashbox  -> ec2-crashbox
```

Policy denies all non-job types in Phase 1, so only `aws-batch` actually reaches the mock adapter.

## Resource preset mapping

```text
tiny:
  vcpus: 0.25
  cpuUnits: 256
  memoryMiB: 512
  queue: sandbox-dev-tiny

small:
  vcpus: 0.5
  cpuUnits: 512
  memoryMiB: 1024
  queue: sandbox-dev-small

medium:
  vcpus: 1
  cpuUnits: 1024
  memoryMiB: 2048
  queue: sandbox-dev-medium

large:
  vcpus: 2
  cpuUnits: 2048
  memoryMiB: 4096
  queue: sandbox-dev-large
```

## Plan includes

- workload ID
- lane
- queue name
- image URI
- command
- resources
- environment variables
- secret references
- network settings
- log settings
- artifact settings
- lifecycle/timeout/expiry
- tags

## Required tags

Every future AWS resource should be tagged with:

```text
ManagedBy=sandbox-execution-layer
SandboxWorkloadId
Owner
Project
Actor
ActorTeam
ProjectOwnerTeam
ExecutionLane
Queue
TTL
```

## Second-stage plan authorization

After planning, the generated plan is checked again.

This catches bugs where a safe-looking manifest accidentally resolves into unsafe infrastructure.

Phase 1 plan authorization checks:

- public IP is false
- public exposure is absent
- developer plans do not exceed self-serve vCPU allowance
- required tags exist
- expiresAt exists
