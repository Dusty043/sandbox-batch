// Contract tests: the same behavioral guarantees InMemoryWorkloadStore/
// InMemoryAuditStore provide, asserted against the real Postgres-backed
// implementations. Requires DATABASE_URL (a real, disposable Postgres —
// see supabase/migrations/001_init.sql for schema). Skipped entirely
// otherwise, so `npm test`/CI stay green without a database available.
import test from "node:test";
import assert from "node:assert/strict";
import { PostgresWorkloadStore } from "../src/store/postgres-workload-store.js";
import { PostgresAuditStore } from "../src/store/postgres-audit-store.js";
import { getSql, closeSql } from "../src/store/postgres-client.js";
import type { WorkloadRecord } from "../src/types.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const skip = !hasDb;

function makeRecord(overrides: Partial<WorkloadRecord> = {}): WorkloadRecord {
  return {
    id: `sw_test_${Math.random().toString(36).slice(2, 10)}`,
    name: "test-workload",
    owner: "ai-platform",
    project: "project-intake-os",
    actorId: "user_dev_001",
    lane: "aws-batch",
    status: "planned",
    manifestJson: { apiVersion: "sandbox/v1" } as never,
    policyDecisionJson: { result: "allow", reasons: [], patches: [], policyResults: [] },
    executionPlanJson: null,
    providerExecutionId: null,
    artifactBucket: null,
    artifactPrefix: null,
    logGroup: null,
    logStream: null,
    createdAt: "2026-06-16T00:00:00.000Z",
    expiresAt: "2026-06-17T00:00:00.000Z",
    updatedAt: "2026-06-16T00:00:00.000Z",
    ...overrides
  };
}

test.beforeEach(async () => {
  if (skip) return;
  const sql = getSql();
  await sql`TRUNCATE workloads, audit_events RESTART IDENTITY`;
});

test.after(async () => {
  if (skip) return;
  await closeSql();
});

test("PostgresWorkloadStore.create returns the record and omits unset optional timestamps", { skip }, async () => {
  const store = new PostgresWorkloadStore();
  const record = makeRecord();

  const created = await store.create(record);

  assert.equal(created.id, record.id);
  assert.equal("startedAt" in created, false);
  assert.equal("finishedAt" in created, false);
  assert.equal("submittedAt" in created, false);
});

test("PostgresWorkloadStore.create throws on a duplicate id", { skip }, async () => {
  const store = new PostgresWorkloadStore();
  const record = makeRecord();
  await store.create(record);

  await assert.rejects(() => store.create(record), /already exists/);
});

test("PostgresWorkloadStore.get returns null for an unknown id", { skip }, async () => {
  const store = new PostgresWorkloadStore();
  const found = await store.get("sw_does_not_exist");
  assert.equal(found, null);
});

test("PostgresWorkloadStore.update merges the patch and always stamps updatedAt itself", { skip }, async () => {
  const store = new PostgresWorkloadStore();
  const record = makeRecord({ updatedAt: "2020-01-01T00:00:00.000Z" });
  await store.create(record);

  const updated = await store.update(record.id, { status: "submitted", updatedAt: "2020-01-01T00:00:00.000Z" });

  assert.equal(updated.status, "submitted");
  assert.notEqual(updated.updatedAt, "2020-01-01T00:00:00.000Z");
  assert.equal(updated.name, record.name, "unpatched fields must be preserved");
});

test("PostgresWorkloadStore.update throws for an unknown id", { skip }, async () => {
  const store = new PostgresWorkloadStore();
  await assert.rejects(() => store.update("sw_does_not_exist", { status: "running" }), /not found/);
});

test("PostgresWorkloadStore.update sets optional timestamps that become defined", { skip }, async () => {
  const store = new PostgresWorkloadStore();
  const record = makeRecord();
  await store.create(record);

  const updated = await store.update(record.id, { startedAt: "2026-06-16T01:00:00.000Z" });

  assert.equal(updated.startedAt, "2026-06-16T01:00:00.000Z");
});

test("PostgresWorkloadStore.list filters by project, actorId, and status", { skip }, async () => {
  const store = new PostgresWorkloadStore();
  await store.create(makeRecord({ project: "proj-a", actorId: "actor-a", status: "planned" }));
  await store.create(makeRecord({ project: "proj-b", actorId: "actor-b", status: "running" }));

  assert.equal((await store.list({ project: "proj-a" })).length, 1);
  assert.equal((await store.list({ actorId: "actor-b" })).length, 1);
  assert.equal((await store.list({ status: "running" })).length, 1);
  assert.equal((await store.list({})).length, 2);
});

test("PostgresWorkloadStore.findExpiredActive finds only active, expired workloads", { skip }, async () => {
  const store = new PostgresWorkloadStore();
  const now = new Date("2026-06-20T00:00:00.000Z");

  await store.create(makeRecord({ status: "running", expiresAt: "2026-06-19T00:00:00.000Z" })); // expired + active
  await store.create(makeRecord({ status: "succeeded", expiresAt: "2026-06-19T00:00:00.000Z" })); // expired but terminal
  await store.create(makeRecord({ status: "running", expiresAt: "2026-06-21T00:00:00.000Z" })); // active but not expired

  const expired = await store.findExpiredActive(now);
  assert.equal(expired.length, 1);
});

test("PostgresAuditStore.append + list preserves insertion order and filters", { skip }, async () => {
  const store = new PostgresAuditStore();
  await store.append({ type: "A", workloadId: "sw_1", actorId: "user_1", projectId: "proj_1", details: {} });
  await store.append({ type: "B", workloadId: "sw_1", actorId: "user_1", projectId: "proj_1", details: {} });
  await store.append({ type: "A", workloadId: "sw_2", actorId: "user_1", projectId: "proj_1", details: { note: "x" } });

  const all = await store.list({});
  assert.deepEqual(all.map((e) => e.type), ["A", "B", "A"]);

  const forWorkload1 = await store.list({ workloadId: "sw_1" });
  assert.equal(forWorkload1.length, 2);

  const typeA = await store.list({ type: "A" });
  assert.equal(typeA.length, 2);
  assert.deepEqual(typeA[1].details, { note: "x" });
});
