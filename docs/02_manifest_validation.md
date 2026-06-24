# Manifest Validation

The manifest is the developer-facing contract.

Phase 1 validates JSON manifests. YAML can be added later as a thin parser layer; the underlying contract should stay the same.

## Required shape

```json
{
  "apiVersion": "sandbox/v1",
  "kind": "Workload",
  "metadata": {
    "name": "eval-smoke",
    "project": "project-intake-os",
    "owner": "ai-platform"
  },
  "spec": {
    "type": "job",
    "image": { "uri": "123456789.dkr.ecr.ap-southeast-1.amazonaws.com/intake-os:git-abc123" },
    "command": ["pnpm", "demo:evaluation-orchestrator"],
    "resources": { "preset": "small" },
    "network": { "exposure": "none" },
    "persistence": { "mode": "artifact" },
    "artifacts": { "collect": ["/app/artifacts"], "retentionDays": 7 },
    "logs": { "retentionDays": 14 },
    "lifecycle": { "ttlHours": 4, "maxRuntimeMinutes": 60, "retryAttempts": 0 }
  }
}
```

## Normalized defaults

The validator fills a few safe defaults:

```text
spec.env = {}
spec.secrets = []
spec.network.ports = []
spec.artifacts.collect = []
spec.artifacts.retentionDays = 7
spec.logs.retentionDays = 14
spec.lifecycle.retryAttempts = 0
```

## Validation style

Validation errors include a path and message.

Example:

```json
{
  "path": "spec.lifecycle.ttlHours",
  "message": "Expected positive integer."
}
```

This is intended for CLI/API/UI display.

## Phase 1 supported workload type

The validator accepts the broader enum:

```text
job | service | scheduled | crashbox
```

But the policy engine denies unsupported Phase 1 types.

This keeps the contract forward-compatible while keeping the MVP narrow.
