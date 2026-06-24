# Policy Engine

Policy answers this question:

```text
Can this actor submit this workload for this project under the current sandbox profile?
```

It does not ask:

```text
Can this actor call AWS Batch or ECS APIs?
```

Only the future sandbox service role should have AWS execution permissions.

## Policy inputs

The evaluator receives:

- actor
- project
- normalized manifest
- policy profile

Example actor:

```json
{
  "id": "user_dev_001",
  "role": "developer",
  "team": "ai-platform"
}
```

Example project:

```json
{
  "id": "project-intake-os",
  "ownerTeam": "ai-platform",
  "sensitivity": "internal"
}
```

## Policy outcomes

Phase 1 supports four outcomes:

```text
allow
mutate
requires_approval
deny
```

Precedence:

```text
deny > requires_approval > mutate > allow
```

## Default Phase 1 rules

Self-serve allows:

- `type: job`
- approved image prefix
- `resources.preset: tiny | small`
- `network.exposure: none`
- `persistence.mode: ephemeral | artifact`
- TTL <= 24h
- runtime <= 240 minutes
- retryAttempts <= 1
- artifact retention <= 14 days
- log retention <= 14 days

Requires approval:

- `resources.preset: medium`
- `network.exposure: private`
- `image: :latest`
- named secret references

Denied:

- `type: service | scheduled | crashbox`
- `resources.preset: large`
- `network.exposure: public`
- `persistence.mode: volume`
- raw secret-like env vars
- unapproved image registry
- privileged containers
- host mounts
- TTL > 168h
- runtime > 1440 minutes

## Mutation examples

Policy can cap self-serve values instead of requiring a human.

Example:

```text
requested ttlHours: 72
mutated ttlHours: 24
```

Example:

```text
requested logs.retentionDays: 30
mutated logs.retentionDays: 14
```

In `SandboxService.submit`, mutations are auto-applied by default, then policy is re-evaluated.

For pure dry-runs, the mutation decision is shown without submission.
