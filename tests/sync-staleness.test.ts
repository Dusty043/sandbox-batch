import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SandboxService } from "../src/sandbox-service.js";
import { InMemoryWorkloadStore } from "../src/store/in-memory-store.js";
import { InMemoryAuditStore } from "../src/audit/audit-store.js";
import { MockSandboxAdapter } from "../src/adapters/mock-adapter.js";
import type { Actor, Project, SandboxAdapter, ExecutionPlan, SubmitResult } from "../src/types.js";

const actor: Actor = { id: "user_dev_001", role: "developer", team: "ai-platform" };
const project: Project = { id: "project-intake-os", ownerTeam: "ai-platform", sensitivity: "internal" };

async function loadManifest(name: string): Promise<unknown> {
  return JSON.parse(
    await readFile(new URL(`../examples/workloads/${name}`, import.meta.url), "utf8")
  ) as unknown;
}

// Wraps MockSandboxAdapter to count getStatus calls without changing the adapter itself.
class CountingAdapter implements SandboxAdapter {
  getStatusCalls = 0;
  private inner = new MockSandboxAdapter();

  submit(plan: ExecutionPlan): Promise<SubmitResult> {
    return this.inner.submit(plan);
  }
  cancel(providerExecutionId: string): Promise<void> {
    return this.inner.cancel(providerExecutionId);
  }
  getStatus(providerExecutionId: string): Promise<string> {
    this.getStatusCalls++;
    return this.inner.getStatus(providerExecutionId);
  }
  getLogs(providerExecutionId: string): Promise<string[]> {
    return this.inner.getLogs(providerExecutionId);
  }
  markSucceeded(providerExecutionId: string): Promise<void> {
    return this.inner.markSucceeded(providerExecutionId);
  }
  markFailed(providerExecutionId: string, reason?: string): Promise<void> {
    return this.inner.markFailed(providerExecutionId, reason);
  }
}

function createService(adapter: CountingAdapter, clock: () => Date) {
  return new SandboxService({
    workloadStore: new InMemoryWorkloadStore(),
    auditStore: new InMemoryAuditStore(),
    adapter,
    clock
  });
}

test("syncStatus with maxStaleMs skips adapter.getStatus for a fresh record", async () => {
  let now = new Date();
  const adapter = new CountingAdapter();
  const service = createService(adapter, () => now);
  const manifest = await loadManifest("small-job.json");
  const submitted = await service.submit({ actor, project, manifest });
  assert.equal(submitted.result, "allow");

  now = new Date(now.getTime() + 2_000); // 2s later — well within a 10s window
  await service.syncStatus(submitted.workloadId, { maxStaleMs: 10_000 });

  assert.equal(adapter.getStatusCalls, 0);
});

test("syncStatus with maxStaleMs calls adapter.getStatus once a record is stale", async () => {
  let now = new Date();
  const adapter = new CountingAdapter();
  const service = createService(adapter, () => now);
  const manifest = await loadManifest("small-job.json");
  const submitted = await service.submit({ actor, project, manifest });
  assert.equal(submitted.result, "allow");

  now = new Date(now.getTime() + 11_000); // past the 10s window
  await service.syncStatus(submitted.workloadId, { maxStaleMs: 10_000 });

  assert.equal(adapter.getStatusCalls, 1);
});

test("syncStatus with maxStaleMs still never calls adapter.getStatus for a terminal record", async () => {
  let now = new Date();
  const adapter = new CountingAdapter();
  const service = createService(adapter, () => now);
  const manifest = await loadManifest("small-job.json");
  const submitted = await service.submit({ actor, project, manifest });
  assert.equal(submitted.result, "allow");

  await service.forceMockComplete({ workloadId: submitted.workloadId, outcome: "succeeded" });
  adapter.getStatusCalls = 0; // reset after forceMockComplete's own internal sync

  now = new Date(now.getTime() + 60_000);
  await service.syncStatus(submitted.workloadId, { maxStaleMs: 10_000 });

  assert.equal(adapter.getStatusCalls, 0);
});

test("syncStatus with no maxStaleMs always syncs (existing behavior unchanged)", async () => {
  let now = new Date();
  const adapter = new CountingAdapter();
  const service = createService(adapter, () => now);
  const manifest = await loadManifest("small-job.json");
  const submitted = await service.submit({ actor, project, manifest });
  assert.equal(submitted.result, "allow");

  now = new Date(now.getTime() + 1_000);
  await service.syncStatus(submitted.workloadId);

  assert.equal(adapter.getStatusCalls, 1);
});

test("getSubmissionReport uses a 10s staleness window before re-syncing", async () => {
  let now = new Date();
  const adapter = new CountingAdapter();
  const service = createService(adapter, () => now);
  const manifest = await loadManifest("small-job.json");
  const submitted = await service.submit({ actor, project, manifest });
  assert.equal(submitted.result, "allow");

  now = new Date(now.getTime() + 2_000);
  await service.getSubmissionReport(submitted.workloadId);
  assert.equal(adapter.getStatusCalls, 0, "fresh record should not trigger a sync");

  now = new Date(now.getTime() + 11_000);
  const report = await service.getSubmissionReport(submitted.workloadId);
  assert.equal(adapter.getStatusCalls, 1, "stale record should trigger exactly one sync");
  assert.ok(report);
});
