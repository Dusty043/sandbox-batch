import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SandboxService } from "../src/sandbox-service.js";
import { InMemoryWorkloadStore } from "../src/store/in-memory-store.js";
import { InMemoryAuditStore } from "../src/audit/audit-store.js";
import { MockSandboxAdapter } from "../src/adapters/mock-adapter.js";
import type { Actor, Project } from "../src/types.js";

const actor: Actor = { id: "user_dev_001", role: "developer", team: "ai-platform" };
const project: Project = { id: "project-intake-os", ownerTeam: "ai-platform", sensitivity: "internal" };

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
    clock: () => new Date("2026-06-16T00:00:00.000Z")
  });
  return { service, auditStore, adapter };
}

test("submit allowed workload creates record and provider execution", async () => {
  const { service, auditStore } = createService();
  const manifest = await loadManifest("small-job.json");

  const result = await service.submit({ actor, project, manifest });

  assert.equal(result.result, "allow");
  assert.equal(result.status, "submitted");
  assert.ok(result.providerExecutionId.startsWith("mock:"));

  const record = await service.getWorkload(result.workloadId);
  assert.equal(record!.status, "submitted");

  const auditEvents = await auditStore.list({ workloadId: result.workloadId });
  assert.ok(auditEvents.some((event) => event.type === "SANDBOX_EXECUTION_PLANNED"));
});

test("submit approval-required workload creates pending approval record", async () => {
  const { service } = createService();
  const manifest = await loadManifest("private-network-approval.json");

  const result = await service.submit({ actor, project, manifest });

  assert.equal(result.result, "requires_approval");
  assert.equal(result.status, "pending_approval");
});

test("submit denied workload creates policy_denied record", async () => {
  const { service } = createService();
  const manifest = await loadManifest("denied-public-network.json");

  const result = await service.submit({ actor, project, manifest });

  assert.equal(result.result, "deny");
  assert.equal(result.status, "policy_denied");
});

test("policy mutations auto-apply then submit", async () => {
  const { service } = createService();
  const manifest = await loadManifest("mutated-ttl.json");

  const result = await service.submit({ actor, project, manifest });

  assert.equal(result.result, "allow");
  assert.equal(result.record.manifestJson!.spec.lifecycle.ttlHours, 24);
  assert.equal(result.record.manifestJson!.spec.logs.retentionDays, 14);
});

test("cancel allowed workload updates status", async () => {
  const { service } = createService();
  const manifest = await loadManifest("small-job.json");
  const submitted = await service.submit({ actor, project, manifest });

  const cancelled = await service.cancel({ actor, workloadId: submitted.workloadId });

  assert.equal(cancelled.result, "cancelled");
  assert.equal(cancelled.record.status, "cancelled");
});

test("getSubmissionReport returns a consolidated who/what/happened record", async () => {
  const { service, adapter } = createService();
  const manifest = await loadManifest("small-job.json");
  const submitted = await service.submit({ actor, project, manifest });
  assert.equal(submitted.result, "allow");

  adapter.markSucceeded(submitted.providerExecutionId);
  await service.syncWorkload(submitted.workloadId);

  const report = await service.getSubmissionReport(submitted.workloadId);

  assert.ok(report);
  assert.equal(report!.workloadId, submitted.workloadId);
  assert.equal(report!.submittedBy, actor.id);
  assert.equal(report!.project, project.id);
  assert.equal(report!.status, "succeeded");
  assert.equal(report!.manifest!.metadata.name, "eval-smoke");
  assert.equal(report!.policyDecision!.result, "allow");
  assert.equal(report!.providerExecutionId, submitted.providerExecutionId);
  assert.ok(report!.timeline.some((event) => event.type === "SANDBOX_WORKLOAD_SUBMITTED"));
  assert.ok(report!.timeline.some((event) => event.type === "SANDBOX_WORKLOAD_STATUS_SYNCED"));
  assert.ok(Array.isArray(report!.logs));
});

test("getSubmissionReport returns null for an unknown workload", async () => {
  const { service } = createService();
  const report = await service.getSubmissionReport("sw_does_not_exist");
  assert.equal(report, null);
});
