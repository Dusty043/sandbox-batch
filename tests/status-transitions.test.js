import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SandboxService } from "../src/sandbox-service.js";
import { InMemoryWorkloadStore } from "../src/store/in-memory-store.js";
import { InMemoryAuditStore } from "../src/audit/audit-store.js";
import { MockSandboxAdapter } from "../src/adapters/mock-adapter.js";
import { defaultPolicyProfile } from "../src/policy/default-profile.js";

const actor = { id: "user_dev_001", role: "developer", team: "ai-platform" };
const project = { id: "project-intake-os", ownerTeam: "ai-platform", sensitivity: "internal" };
const clock = () => new Date("2026-06-17T00:00:00.000Z");

async function loadManifest(name) {
  return JSON.parse(
    await readFile(new URL(`../examples/workloads/${name}`, import.meta.url), "utf8")
  );
}

function createService(clockOverride) {
  const auditStore = new InMemoryAuditStore();
  const adapter = new MockSandboxAdapter();
  const service = new SandboxService({
    workloadStore: new InMemoryWorkloadStore(),
    auditStore,
    adapter,
    policyProfile: defaultPolicyProfile,
    clock: clockOverride ?? clock
  });
  return { service, auditStore, adapter };
}

async function countAuditEvents(service, workloadId, type) {
  const events = await service.getAudit(workloadId);
  return events.filter((e) => e.type === type).length;
}

// --- planned → submitted ---

test("transition: planned → submitted on adapter.submit()", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const result = await service.submit({ actor, project, manifest });

  // Service creates the record as "planned" then updates to "submitted" after adapter.submit()
  assert.equal(result.status, "submitted");
  assert.equal(result.result, "allow");

  const record = await service.getWorkload(result.workloadId);
  assert.equal(record.status, "submitted");
  assert.ok(record.providerExecutionId, "providerExecutionId must be set after submit");
});

// --- submitted → running ---

test("transition: submitted → running on syncStatus (provider reports running)", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const submitted = await service.submit({ actor, project, manifest });
  assert.equal(submitted.status, "submitted");

  // Mock adapter immediately reports "running" after submit
  const synced = await service.syncWorkload(submitted.workloadId);
  assert.equal(synced.status, "running");
});

// --- running → succeeded ---

test("transition: running → succeeded via forceMockComplete", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const submitted = await service.submit({ actor, project, manifest });
  await service.syncWorkload(submitted.workloadId); // submitted → running

  const { result, record } = await service.forceMockComplete({
    workloadId: submitted.workloadId,
    outcome: "succeeded"
  });

  assert.equal(result, "ok");
  assert.equal(record.status, "succeeded");
  assert.ok(record.finishedAt, "finishedAt must be set on succeeded");
});

// --- running → failed ---

test("transition: running → failed via forceMockComplete", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const submitted = await service.submit({ actor, project, manifest });
  await service.syncWorkload(submitted.workloadId); // submitted → running

  const { result, record } = await service.forceMockComplete({
    workloadId: submitted.workloadId,
    outcome: "failed",
    reason: "oom"
  });

  assert.equal(result, "ok");
  assert.equal(record.status, "failed");
  assert.ok(record.finishedAt, "finishedAt must be set on failed");
});

// --- submitted → cancelled ---

test("transition: submitted → cancelled on cancel()", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const submitted = await service.submit({ actor, project, manifest });
  assert.equal(submitted.status, "submitted");

  const cancelled = await service.cancel({ actor, workloadId: submitted.workloadId });
  assert.equal(cancelled.result, "cancelled");
  assert.equal(cancelled.record.status, "cancelled");
  assert.ok(cancelled.record.finishedAt, "finishedAt must be set on cancelled");
});

// --- running → cancelled ---

test("transition: running → cancelled on cancel()", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const submitted = await service.submit({ actor, project, manifest });
  await service.syncWorkload(submitted.workloadId); // submitted → running

  const record = await service.getWorkload(submitted.workloadId);
  assert.equal(record.status, "running");

  const cancelled = await service.cancel({ actor, workloadId: submitted.workloadId });
  assert.equal(cancelled.result, "cancelled");
  assert.equal(cancelled.record.status, "cancelled");
});

// --- submitted → expired ---

test("transition: submitted → expired on cleanupExpired()", async () => {
  const manifest = await loadManifest("small-job.json");
  const pastClock = () => new Date("2026-06-15T00:00:00.000Z");
  const futureClock = () => new Date("2026-06-17T12:00:00.000Z");

  const { service } = createService(pastClock);
  const submitted = await service.submit({ actor, project, manifest });
  assert.equal(submitted.status, "submitted");

  service.clock = futureClock;
  const cleaned = await service.cleanupExpired();

  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].id, submitted.workloadId);
  assert.equal(cleaned[0].status, "expired");
  assert.ok(cleaned[0].finishedAt, "finishedAt must be set on expired");
});

// --- running → expired ---

test("transition: running → expired on cleanupExpired()", async () => {
  const manifest = await loadManifest("small-job.json");
  const pastClock = () => new Date("2026-06-15T00:00:00.000Z");
  const futureClock = () => new Date("2026-06-17T12:00:00.000Z");

  const { service } = createService(pastClock);
  const submitted = await service.submit({ actor, project, manifest });
  service.clock = pastClock; // keep clock in past for syncWorkload
  await service.syncWorkload(submitted.workloadId); // submitted → running

  const record = await service.getWorkload(submitted.workloadId);
  assert.equal(record.status, "running");

  service.clock = futureClock;
  const cleaned = await service.cleanupExpired();

  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].status, "expired");
});

// --- syncStatus no-op ---

test("syncStatus is a no-op when provider status has not changed", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const submitted = await service.submit({ actor, project, manifest });
  // First sync: submitted → running (emits SANDBOX_WORKLOAD_STATUS_SYNCED)
  await service.syncWorkload(submitted.workloadId);
  const afterFirstSync = await countAuditEvents(service, submitted.workloadId, "SANDBOX_WORKLOAD_STATUS_SYNCED");

  // Second sync: still running — no status change, no new audit event
  const record = await service.syncWorkload(submitted.workloadId);
  assert.equal(record.status, "running");

  const afterSecondSync = await countAuditEvents(service, submitted.workloadId, "SANDBOX_WORKLOAD_STATUS_SYNCED");
  assert.equal(afterSecondSync, afterFirstSync, "no new SANDBOX_WORKLOAD_STATUS_SYNCED event should be emitted on no-op sync");
});

// --- audit events for each transition ---

test("submit() emits SANDBOX_WORKLOAD_SUBMITTED, SANDBOX_EXECUTION_PLANNED, SANDBOX_WORKLOAD_PROVIDER_SUBMITTED", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const submitted = await service.submit({ actor, project, manifest });
  const events = await service.getAudit(submitted.workloadId);
  const types = events.map((e) => e.type);

  assert.ok(types.includes("SANDBOX_WORKLOAD_SUBMITTED"));
  assert.ok(types.includes("SANDBOX_EXECUTION_PLANNED"));
  assert.ok(types.includes("SANDBOX_WORKLOAD_PROVIDER_SUBMITTED"));
});

test("syncStatus() emits SANDBOX_WORKLOAD_STATUS_SYNCED on status change", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const submitted = await service.submit({ actor, project, manifest });
  await service.syncWorkload(submitted.workloadId);

  const count = await countAuditEvents(service, submitted.workloadId, "SANDBOX_WORKLOAD_STATUS_SYNCED");
  assert.ok(count >= 1, "at least one SANDBOX_WORKLOAD_STATUS_SYNCED event expected");
});

test("cancel() emits SANDBOX_WORKLOAD_CANCELLED", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const submitted = await service.submit({ actor, project, manifest });
  await service.cancel({ actor, workloadId: submitted.workloadId });

  const count = await countAuditEvents(service, submitted.workloadId, "SANDBOX_WORKLOAD_CANCELLED");
  assert.equal(count, 1);
});

test("cleanupExpired() emits SANDBOX_WORKLOAD_EXPIRED", async () => {
  const manifest = await loadManifest("small-job.json");
  const { service } = createService(() => new Date("2026-06-15T00:00:00.000Z"));
  const submitted = await service.submit({ actor, project, manifest });

  service.clock = () => new Date("2026-06-17T12:00:00.000Z");
  await service.cleanupExpired();

  const count = await countAuditEvents(service, submitted.workloadId, "SANDBOX_WORKLOAD_EXPIRED");
  assert.equal(count, 1);
});
