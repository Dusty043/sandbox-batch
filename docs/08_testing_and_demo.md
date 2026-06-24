# Testing and Demo

## Run tests

```bash
npm test
```

The test suite covers:

- manifest normalization
- validation errors
- policy allow
- policy approval-required
- policy deny
- policy mutation
- plan generation
- plan authorization
- submit
- cancel

## CLI dry-run

```bash
node src/cli.js dry-run examples/workloads/small-job.json
```

Expected result:

```text
result: allow
executionPlan present
```

## CLI submit

```bash
node src/cli.js submit examples/workloads/small-job.json
```

Expected result:

```text
status: submitted
providerExecutionId starts with mock:
```

## Try approval case

```bash
node src/cli.js dry-run examples/workloads/private-network-approval.json
```

Expected result:

```text
result: requires_approval
reason mentions private network
```

## Try denial case

```bash
node src/cli.js dry-run examples/workloads/denied-public-network.json
```

Expected result:

```text
result: deny
reason mentions service/public exposure
```

## Try mutation case

```bash
node src/cli.js dry-run examples/workloads/mutated-ttl.json
```

Expected result:

```text
result: mutate
patches cap ttl, runtime, retries, logs retention, and artifact retention
```

Submit auto-applies mutations:

```bash
node src/cli.js submit examples/workloads/mutated-ttl.json
```

Expected result:

```text
result: allow
record.manifestJson contains capped values
```
