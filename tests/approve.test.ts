import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SandboxService } from "../src/sandbox-service.js";
import { InMemoryWorkloadStore } from "../src/store/in-memory-store.js";
import { InMemoryAuditStore } from "../src/audit/audit-store.js";
import { MockSandboxAdapter } from "../src/adapters/mock-adapter.js";
import { defaultPolicyProfile } from "../src/policy/default-profile.js";
import type { Actor, Project, PolicyProfile } from "../src/types.js";

const submitter: Actor = { id: "user_dev_001", role: "developer", team: "ai-platform" };
const approver: Actor = { id: "user_admin_001", role: "platform_admin", team: "ai-platform" };
const project: Project = { id: "project-intake-os", ownerTeam: "ai-platform", sensitivity: "internal" };

async function loadManifest(name: string): Promise<unknown> {
  return JSON.parse(
    await readFile(new URL(`../examples/workloads/${name}`, import.meta.url), "utf8")
  ) as unknown;
}

function createService(profile: PolicyProfile = defaultPolicyProfile) {
  return new SandboxService({
    workloadStore: new InMemoryWorkloadStore(),
    auditStore: new InMemoryAuditStore(),
    adapter: new MockSandboxAdapter(),
    policyProfile: profile,
    clock: () => new Date("2026-06-16T00:00:00.000Z")
  });
}

async function submitPendingApproval(service: SandboxService) {
  const manifest = await loadManifest("private-network-approval.json");
  const submitted = await service.submit({ actor: submitter, project, manifest });
  assert.equal(submitted.result, "requires_approval");
  return submitted.workloadId;
}

test("approve() dispatches a pending_approval workload to the provider", async () => {
  const service = createService();
  const workloadId = await submitPendingApproval(service);

  const result = await service.approve({ actor: approver, workloadId });

  assert.equal(result.result, "allow");
  assert.ok(result.providerExecutionId);
  assert.equal(result.record!.status, "submitted");
});

test("approve() rejects an actor without an approver role", async () => {
  const service = createService();
  const workloadId = await submitPendingApproval(service);

  const result = await service.approve({ actor: submitter, workloadId });

  assert.equal(result.result, "deny");
  const record = await service.getWorkload(workloadId);
  assert.equal(record!.status, "pending_approval");
});

test("approve() returns not_found for an unknown workload", async () => {
  const service = createService();
  const result = await service.approve({ actor: approver, workloadId: "sw_does_not_exist" });
  assert.equal(result.result, "not_found");
});

test("approve() rejects a workload that isn't pending_approval", async () => {
  const service = createService();
  const manifest = await loadManifest("small-job.json");
  const submitted = await service.submit({ actor: submitter, project, manifest });
  assert.equal(submitted.result, "allow");

  const result = await service.approve({ actor: approver, workloadId: submitted.workloadId });
  assert.equal(result.result, "invalid_state");
});

test("approve() cannot be called twice on the same workload", async () => {
  const service = createService();
  const workloadId = await submitPendingApproval(service);

  const first = await service.approve({ actor: approver, workloadId });
  assert.equal(first.result, "allow");

  const second = await service.approve({ actor: approver, workloadId });
  assert.equal(second.result, "invalid_state");
});

test("approve() records who approved and who originally submitted", async () => {
  const service = createService();
  const workloadId = await submitPendingApproval(service);

  await service.approve({ actor: approver, workloadId });

  const events = await service.getAudit(workloadId);
  const approved = events.find((e) => e.type === "SANDBOX_WORKLOAD_APPROVED");
  assert.ok(approved);
  assert.equal(approved!.actorId, approver.id);
  assert.equal(approved!.details.submittedBy, submitter.id);
});
