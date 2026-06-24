# Demo API Contract

The demo API is intentionally simple and uses Node's built-in HTTP server.

Run:

```bash
npm run server
```

Default port:

```text
8787
```

## Health

```http
GET /health
```

Response:

```json
{
  "ok": true,
  "service": "sandbox-runtime-phase1"
}
```

## Submit workload

```http
POST /sandbox/workloads
Content-Type: application/json
```

Body:

```json
{
  "actor": { "id": "user_dev_001", "role": "developer", "team": "ai-platform" },
  "project": { "id": "project-intake-os", "ownerTeam": "ai-platform", "sensitivity": "internal" },
  "manifest": {}
}
```

Try:

```bash
curl -s -X POST http://localhost:8787/sandbox/workloads \
  -H 'content-type: application/json' \
  --data @examples/api-submit-small-job.json
```

## List workloads

```http
GET /sandbox/workloads
```

## Get workload

```http
GET /sandbox/workloads/:id
```

## Cancel workload

```http
POST /sandbox/workloads/:id/cancel
```

Optional body:

```json
{
  "actor": { "id": "user_dev_001", "role": "developer", "team": "ai-platform" }
}
```

## Get logs

```http
GET /sandbox/workloads/:id/logs
```

For Phase 1 this returns mock adapter logs.

## Production caveat

This API is for demo only. Phase 2/3 should add real auth, persistent storage, request tracing, pagination, and proper error typing.
