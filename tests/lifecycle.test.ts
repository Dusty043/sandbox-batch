import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SandboxService } from "../src/sandbox-service.js";
import { InMemoryWorkloadStore } from "../src/store/in-memory-store.js";
import { InMemoryAuditStore } from "../src/audit/audit-store.js";
import { MockSandboxAdapter } from "../src/adapters/mock-adapter.js";
import { defaultPolicyProfile } from "../src/policy/default-profile.js";
import type { Actor, Project } from "../src/types.js";

const actor: Actor = { id: "user_dev_001", role: "developer", team: "ai-platform" };
const project: Project = { id: "project-intake-os", ownerTeam: "ai-platform", sensitivity: "internal" };
const clock = () => new Date("2026-06-17T00:00:00.000Z");

async function loadManifest(name: string): Promise<unknown> {
  return JSON.parse(
    await readFile(new URL(`../examples/workloads/${name}`, import.meta.url), "utf8")
  ) as unknown;
}

function createService() {
  const auditStore = new InMemoryAuditStore();
  const adapter = new MockSandboxAdapter();
  const service = new SandboxService({
    workloadStore: new InMemoryWorkloadStore(),
    auditStore,
    adapter,
    policyProfile: defaultPolicyProfile,
    clock
  });
  return { service, auditStore, adapter };
}

// --- syncWorkload ---

test("syncWorkload transitions submitted to running after mock submit", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const submitted = await service.submit({ actor, project, manifest });
  assert.equal(submitted.status, "submitted");

  const synced = await service.syncWorkload(submitted.workloadId);
  assert.equal(synced!.status, "running");
});

test("syncWorkload returns null for unknown workload", async () => {
  const { service } = createService();
  const result = await service.syncWorkload("sw_doesnotexist");
  assert.equal(result, null);
});

// --- syncActive ---

test("syncActive advances all active workloads", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const a = await service.submit({ actor, project, manifest });
  const b = await service.submit({ actor, project, manifest });

  const results = await service.syncActive();

  assert.equal(results.length, 2);
  assert.ok(results.every((r) => r.status === "running"));

  const recordA = await service.getWorkload(a.workloadId);
  const recordB = await service.getWorkload(b.workloadId);
  assert.equal(recordA!.status, "running");
  assert.equal(recordB!.status, "running");
});

test("syncActive skips workloads without a providerExecutionId", async () => {
  const { service } = createService();
  const manifest = await loadManifest("private-network-approval.json");

  const pending = await service.submit({ actor, project, manifest });
  assert.equal(pending.status, "pending_approval");

  const results = await service.syncActive();
  assert.equal(results.length, 0);
});

test("syncActive does not throw when one sync fails", async () => {
  const { service, adapter } = createService();
  const manifest = await loadManifest("small-job.json");

  const submitted = await service.submit({ actor, project, manifest });

  const original = adapter.getStatus.bind(adapter);
  let calls = 0;
  adapter.getStatus = async (id: string) => {
    if (calls++ === 0) throw new Error("provider down");
    return original(id);
  };

  await assert.doesNotReject(() => service.syncActive());

  const record = await service.getWorkload(submitted.workloadId);
  assert.equal(record!.status, "submitted");
});

// --- getAudit ---

test("getAudit returns events for a workload in submission order", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const submitted = await service.submit({ actor, project, manifest });
  const events = await service.getAudit(submitted.workloadId);

  assert.ok(events.length >= 3);
  assert.equal(events[0].type, "SANDBOX_WORKLOAD_SUBMITTED");
  assert.ok(events.some((e) => e.type === "SANDBOX_EXECUTION_PLANNED"));
  assert.ok(events.some((e) => e.type === "SANDBOX_WORKLOAD_PROVIDER_SUBMITTED"));
});

test("getAudit returns empty array for unknown workload", async () => {
  const { service } = createService();
  const events = await service.getAudit("sw_unknown");
  assert.deepEqual(events, []);
});

// --- forceMockComplete ---

test("forceMockComplete succeeded transitions workload to succeeded", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const submitted = await service.submit({ actor, project, manifest });
  const result = await service.forceMockComplete({ workloadId: submitted.workloadId, outcome: "succeeded" });

  assert.equal(result.result, "ok");
  assert.equal(result.record!.status, "succeeded");

  const record = await service.getWorkload(submitted.workloadId);
  assert.equal(record!.status, "succeeded");
  assert.ok(record!.finishedAt);
});

test("forceMockComplete failed transitions workload to failed", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const submitted = await service.submit({ actor, project, manifest });
  const result = await service.forceMockComplete({
    workloadId: submitted.workloadId,
    outcome: "failed",
    reason: "oom"
  });

  assert.equal(result.result, "ok");
  assert.equal(result.record!.status, "failed");
});

test("forceMockComplete emits status sync audit event", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const submitted = await service.submit({ actor, project, manifest });
  await service.forceMockComplete({ workloadId: submitted.workloadId, outcome: "succeeded" });

  const events = await service.getAudit(submitted.workloadId);
  assert.ok(events.some((e) => e.type === "SANDBOX_WORKLOAD_STATUS_SYNCED"));
});

test("forceMockComplete returns not_found for unknown workload", async () => {
  const { service } = createService();
  const result = await service.forceMockComplete({ workloadId: "sw_ghost", outcome: "succeeded" });
  assert.equal(result.result, "not_found");
});

test("forceMockComplete returns not_running when workload has no providerExecutionId", async () => {
  const { service } = createService();
  const manifest = await loadManifest("private-network-approval.json");

  const pending = await service.submit({ actor, project, manifest });
  const result = await service.forceMockComplete({ workloadId: pending.workloadId, outcome: "succeeded" });
  assert.equal(result.result, "not_running");
});

test("forceMockComplete returns invalid_outcome for bad outcome value", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const submitted = await service.submit({ actor, project, manifest });
  const result = await service.forceMockComplete({
    workloadId: submitted.workloadId,
    outcome: "exploded" as "succeeded"
  });
  assert.equal(result.result, "invalid_outcome");
});

test("forceMockComplete returns unsupported when adapter lacks markSucceeded", async () => {
  const { service, adapter } = createService();
  (adapter as any).markSucceeded = null;
  (adapter as any).markFailed = null;

  const manifest = await loadManifest("small-job.json");
  const submitted = await service.submit({ actor, project, manifest });
  const result = await service.forceMockComplete({ workloadId: submitted.workloadId, outcome: "succeeded" });
  assert.equal(result.result, "unsupported");
});

// --- full lifecycle flow ---

test("full lifecycle: submitted -> running -> succeeded with audit trail", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");

  const submitted = await service.submit({ actor, project, manifest });
  assert.equal(submitted.status, "submitted");

  const running = await service.syncWorkload(submitted.workloadId);
  assert.equal(running!.status, "running");

  const { result, record } = await service.forceMockComplete({
    workloadId: submitted.workloadId,
    outcome: "succeeded"
  });
  assert.equal(result, "ok");
  assert.equal(record!.status, "succeeded");

  const events = await service.getAudit(submitted.workloadId);
  const types = events.map((e) => e.type);
  assert.ok(types.includes("SANDBOX_WORKLOAD_SUBMITTED"));
  assert.ok(types.includes("SANDBOX_EXECUTION_PLANNED"));
  assert.ok(types.includes("SANDBOX_WORKLOAD_PROVIDER_SUBMITTED"));
  assert.ok(types.includes("SANDBOX_WORKLOAD_STATUS_SYNCED"));
});

// --- cleanupExpired ---

test("cleanupExpired marks expired active workloads", async () => {
  const manifest = await loadManifest("small-job.json");

  const pastClock = () => new Date("2026-06-16T00:00:00.000Z");
  const service = new SandboxService({
    workloadStore: new InMemoryWorkloadStore(),
    auditStore: new InMemoryAuditStore(),
    adapter: new MockSandboxAdapter(),
    policyProfile: defaultPolicyProfile,
    clock: pastClock
  });

  const submitted = await service.submit({ actor, project, manifest });

  const futureClock = () => new Date("2026-06-17T12:00:00.000Z");
  service.clock = futureClock;

  const cleaned = await service.cleanupExpired();
  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].id, submitted.workloadId);
  assert.equal(cleaned[0].status, "expired");
});
