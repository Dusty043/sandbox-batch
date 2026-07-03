import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SandboxService } from "../src/sandbox-service.js";
import { InMemoryWorkloadStore } from "../src/store/in-memory-store.js";
import { InMemoryAuditStore } from "../src/audit/audit-store.js";
import { defaultPolicyProfile } from "../src/policy/default-profile.js";
import type { Actor, Project, ExecutionPlan, SubmitResult, SandboxAdapter } from "../src/types.js";

const actor: Actor = { id: "user_dev_001", role: "developer", team: "ai-platform" };
const project: Project = { id: "project-intake-os", ownerTeam: "ai-platform", sensitivity: "internal" };

class InjectableAdapter implements SandboxAdapter {
  private _counter = 0;
  private _getStatusResponse = "SUBMITTED";
  _getStatusCallCount = 0;

  setProviderStatus(status: string): void {
    this._getStatusResponse = status;
  }

  async submit(_plan: ExecutionPlan): Promise<SubmitResult> {
    return { providerExecutionId: `inject-${++this._counter}`, status: "submitted" };
  }

  async cancel(_providerExecutionId: string): Promise<void> {}

  async getStatus(_providerExecutionId: string): Promise<string> {
    this._getStatusCallCount++;
    return this._getStatusResponse;
  }

  async getLogs(_providerExecutionId: string): Promise<string[]> {
    return [];
  }
}

async function loadManifest(): Promise<unknown> {
  return JSON.parse(
    await readFile(new URL("../examples/workloads/small-job.json", import.meta.url), "utf8")
  ) as unknown;
}

function createService(adapter: SandboxAdapter) {
  const auditStore = new InMemoryAuditStore();
  const service = new SandboxService({
    workloadStore: new InMemoryWorkloadStore(),
    auditStore,
    adapter,
    policyProfile: defaultPolicyProfile
  });
  return { service, auditStore };
}

async function countSyncEvents(service: SandboxService, workloadId: string): Promise<number> {
  const events = await service.getAudit(workloadId);
  return events.filter((e) => e.type === "SANDBOX_WORKLOAD_STATUS_SYNCED").length;
}

// ---------------------------------------------------------------------------
// Guard: terminal states block provider overwrites
// ---------------------------------------------------------------------------

test("cancelled status is not overwritten when provider reports FAILED", async () => {
  const adapter = new InjectableAdapter();
  const { service } = createService(adapter);
  const manifest = await loadManifest();

  adapter.setProviderStatus("RUNNING");
  const submitted = await service.submit({ actor, project, manifest });

  await service.syncWorkload(submitted.workloadId);
  const running = await service.getWorkload(submitted.workloadId);
  assert.equal(running!.status, "running");

  await service.cancel({ actor, workloadId: submitted.workloadId });
  const cancelled = await service.getWorkload(submitted.workloadId);
  assert.equal(cancelled!.status, "cancelled");

  adapter.setProviderStatus("FAILED");
  const afterSync = await service.syncWorkload(submitted.workloadId);
  assert.equal(afterSync!.status, "cancelled", "cancelled must survive sync reporting FAILED");
});

test("succeeded status is not overwritten when provider reports RUNNING", async () => {
  const adapter = new InjectableAdapter();
  const { service } = createService(adapter);
  const manifest = await loadManifest();

  adapter.setProviderStatus("RUNNING");
  const submitted = await service.submit({ actor, project, manifest });
  await service.syncWorkload(submitted.workloadId);

  adapter.setProviderStatus("SUCCEEDED");
  await service.syncWorkload(submitted.workloadId);
  const succeeded = await service.getWorkload(submitted.workloadId);
  assert.equal(succeeded!.status, "succeeded");

  adapter.setProviderStatus("RUNNING");
  const afterSync = await service.syncWorkload(submitted.workloadId);
  assert.equal(afterSync!.status, "succeeded", "succeeded must survive sync reporting RUNNING");
});

test("failed status is not overwritten when provider reports RUNNING", async () => {
  const adapter = new InjectableAdapter();
  const { service } = createService(adapter);
  const manifest = await loadManifest();

  adapter.setProviderStatus("RUNNING");
  const submitted = await service.submit({ actor, project, manifest });
  await service.syncWorkload(submitted.workloadId);

  adapter.setProviderStatus("FAILED");
  await service.syncWorkload(submitted.workloadId);
  const failed = await service.getWorkload(submitted.workloadId);
  assert.equal(failed!.status, "failed");

  adapter.setProviderStatus("RUNNING");
  const afterSync = await service.syncWorkload(submitted.workloadId);
  assert.equal(afterSync!.status, "failed", "failed must survive sync reporting RUNNING");
});

test("expired status is not overwritten by sync", async () => {
  const manifest = await loadManifest();
  const adapter = new InjectableAdapter();
  adapter.setProviderStatus("RUNNING");

  const pastClock = () => new Date("2026-06-15T00:00:00.000Z");
  const futureClock = () => new Date("2026-06-17T12:00:00.000Z");

  const { service } = createService(adapter);
  service.clock = pastClock;

  const submitted = await service.submit({ actor, project, manifest });
  service.clock = futureClock;
  await service.cleanupExpired();

  const expired = await service.getWorkload(submitted.workloadId);
  assert.equal(expired!.status, "expired");

  const afterSync = await service.syncWorkload(submitted.workloadId);
  assert.equal(afterSync!.status, "expired", "expired must survive sync");
});

// ---------------------------------------------------------------------------
// Guard: adapter.getStatus() is NOT called for terminal workloads
// ---------------------------------------------------------------------------

test("getStatus() is not called when workload is cancelled", async () => {
  const adapter = new InjectableAdapter();
  const { service } = createService(adapter);
  const manifest = await loadManifest();

  adapter.setProviderStatus("RUNNING");
  const submitted = await service.submit({ actor, project, manifest });
  await service.syncWorkload(submitted.workloadId);

  await service.cancel({ actor, workloadId: submitted.workloadId });

  const callsBefore = adapter._getStatusCallCount;
  await service.syncWorkload(submitted.workloadId);
  assert.equal(
    adapter._getStatusCallCount,
    callsBefore,
    "getStatus() must not be called for a cancelled workload"
  );
});

// ---------------------------------------------------------------------------
// Guard: no new audit event is emitted when sync is blocked
// ---------------------------------------------------------------------------

test("no SANDBOX_WORKLOAD_STATUS_SYNCED event emitted when sync is blocked by terminal state", async () => {
  const adapter = new InjectableAdapter();
  const { service } = createService(adapter);
  const manifest = await loadManifest();

  adapter.setProviderStatus("RUNNING");
  const submitted = await service.submit({ actor, project, manifest });
  await service.syncWorkload(submitted.workloadId);
  await service.cancel({ actor, workloadId: submitted.workloadId });

  const syncEventsBefore = await countSyncEvents(service, submitted.workloadId);

  adapter.setProviderStatus("FAILED");
  await service.syncWorkload(submitted.workloadId);

  const syncEventsAfter = await countSyncEvents(service, submitted.workloadId);
  assert.equal(syncEventsAfter, syncEventsBefore, "no new sync audit event should be emitted after guard blocks");
});

// ---------------------------------------------------------------------------
// Guard does NOT block active statuses
// ---------------------------------------------------------------------------

test("submitted status transitions to running — guard does not block active statuses", async () => {
  const adapter = new InjectableAdapter();
  const { service } = createService(adapter);
  const manifest = await loadManifest();

  adapter.setProviderStatus("RUNNING");
  const submitted = await service.submit({ actor, project, manifest });
  assert.equal(submitted.status, "submitted");

  const synced = await service.syncWorkload(submitted.workloadId);
  assert.equal(synced!.status, "running", "active statuses must not be blocked by guard");
});

test("running status transitions to succeeded — guard does not block active statuses", async () => {
  const adapter = new InjectableAdapter();
  const { service } = createService(adapter);
  const manifest = await loadManifest();

  adapter.setProviderStatus("RUNNING");
  const submitted = await service.submit({ actor, project, manifest });
  await service.syncWorkload(submitted.workloadId);

  adapter.setProviderStatus("SUCCEEDED");
  const synced = await service.syncWorkload(submitted.workloadId);
  assert.equal(synced!.status, "succeeded", "running → succeeded must not be blocked");
});
