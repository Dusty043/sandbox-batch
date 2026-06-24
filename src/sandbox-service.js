import { validateAndNormalizeManifest } from "./domain/manifest.js";
import { evaluateSandboxPolicies, applyPolicyMutations } from "./policy/engine.js";
import { buildExecutionPlan, authorizeExecutionPlan } from "./planner/execution-plan.js";
import { hydratePlan } from "./planner/plan-hydrator.js";
import { createWorkloadId } from "./util/id.js";
import { addHours } from "./util/time.js";

const ACTIVE_STATUSES = ["submitted", "planned", "running"];

// Terminal statuses cannot be overwritten by a sync call.
// If the provider reports a different status for a terminal workload,
// the service layer ignores it — the sandbox decision stands.
const TERMINAL_STATUSES = new Set(["succeeded", "failed", "cancelled", "expired", "policy_denied"]);

export class SandboxService {
  constructor({ workloadStore, auditStore, adapter, policyProfile, clock = () => new Date(), config = null }) {
    this.workloadStore = workloadStore;
    this.auditStore = auditStore;
    this.adapter = adapter;
    this.policyProfile = policyProfile;
    this.clock = clock;
    this.config = config;
  }

  async dryRun({ actor, project, manifest: rawManifest }) {
    const validation = validateAndNormalizeManifest(rawManifest);
    if (!validation.ok) {
      return {
        result: "invalid",
        validationErrors: validation.errors
      };
    }

    const manifest = validation.manifest;
    const policyDecision = evaluateSandboxPolicies({
      actor,
      project,
      manifest,
      profile: this.policyProfile
    });

    if (policyDecision.result === "allow") {
      const workloadId = "sw_dryrun00000000";
      const plan = buildExecutionPlan({
        workloadId,
        actor,
        project,
        manifest,
        now: this.clock()
      });
      const planDecision = authorizeExecutionPlan({ actor, plan });
      return {
        result: planDecision.result,
        manifest,
        policyDecision,
        executionPlan: planDecision.result === "allow" ? plan : undefined,
        planDecision
      };
    }

    return {
      result: policyDecision.result,
      manifest,
      policyDecision
    };
  }

  async submit({ actor, project, manifest: rawManifest, autoApplyMutations = true }) {
    const workloadId = createWorkloadId();
    const now = this.clock();

    await this.auditStore.append({
      type: "SANDBOX_WORKLOAD_SUBMITTED",
      workloadId,
      actorId: actor.id,
      projectId: project.id,
      details: { source: "phase1-control-plane" }
    });

    const validation = validateAndNormalizeManifest(rawManifest);
    if (!validation.ok) {
      const record = await this.createTerminalRecord({
        workloadId,
        actor,
        project,
        rawManifest,
        status: "policy_denied",
        policyDecision: {
          result: "deny",
          reasons: validation.errors.map((error) => `${error.path}: ${error.message}`),
          validationErrors: validation.errors
        },
        now
      });

      await this.auditStore.append({
        type: "SANDBOX_MANIFEST_INVALID",
        workloadId,
        actorId: actor.id,
        projectId: project.id,
        details: { validationErrors: validation.errors }
      });

      return {
        workloadId,
        status: record.status,
        result: "invalid",
        validationErrors: validation.errors,
        record
      };
    }

    let manifest = validation.manifest;
    let policyDecision = evaluateSandboxPolicies({
      actor,
      project,
      manifest,
      profile: this.policyProfile
    });

    await this.auditStore.append({
      type: "SANDBOX_POLICY_EVALUATED",
      workloadId,
      actorId: actor.id,
      projectId: project.id,
      details: { result: policyDecision.result, reasons: policyDecision.reasons, patches: policyDecision.patches }
    });

    if (policyDecision.result === "mutate" && autoApplyMutations) {
      manifest = applyPolicyMutations(manifest, policyDecision);

      await this.auditStore.append({
        type: "SANDBOX_POLICY_MUTATED_MANIFEST",
        workloadId,
        actorId: actor.id,
        projectId: project.id,
        details: { patches: policyDecision.patches, reasons: policyDecision.reasons }
      });

      policyDecision = evaluateSandboxPolicies({
        actor,
        project,
        manifest,
        profile: this.policyProfile
      });

      await this.auditStore.append({
        type: "SANDBOX_POLICY_REEVALUATED",
        workloadId,
        actorId: actor.id,
        projectId: project.id,
        details: { result: policyDecision.result, reasons: policyDecision.reasons, patches: policyDecision.patches }
      });
    }

    if (policyDecision.result === "deny") {
      const record = await this.createTerminalRecord({
        workloadId,
        actor,
        project,
        rawManifest: manifest,
        status: "policy_denied",
        policyDecision,
        now
      });

      await this.auditStore.append({
        type: "SANDBOX_POLICY_DENIED",
        workloadId,
        actorId: actor.id,
        projectId: project.id,
        details: { reasons: policyDecision.reasons }
      });

      return {
        workloadId,
        status: record.status,
        result: "deny",
        policyDecision,
        record
      };
    }

    if (policyDecision.result === "requires_approval" || policyDecision.result === "mutate") {
      const status = policyDecision.result === "requires_approval" ? "pending_approval" : "policy_mutation_required";
      const record = await this.createTerminalRecord({
        workloadId,
        actor,
        project,
        rawManifest: manifest,
        status,
        policyDecision,
        now
      });

      await this.auditStore.append({
        type: status === "pending_approval" ? "SANDBOX_APPROVAL_REQUIRED" : "SANDBOX_MUTATION_REQUIRED",
        workloadId,
        actorId: actor.id,
        projectId: project.id,
        details: { reasons: policyDecision.reasons, patches: policyDecision.patches }
      });

      return {
        workloadId,
        status: record.status,
        result: policyDecision.result,
        policyDecision,
        record
      };
    }

    const executionPlan = hydratePlan(
      buildExecutionPlan({ workloadId, actor, project, manifest, now }),
      this.config
    );

    const planDecision = authorizeExecutionPlan({ actor, plan: executionPlan });
    if (planDecision.result !== "allow") {
      const record = await this.createTerminalRecord({
        workloadId,
        actor,
        project,
        rawManifest: manifest,
        status: "policy_denied",
        policyDecision: planDecision,
        executionPlan,
        now
      });

      await this.auditStore.append({
        type: "SANDBOX_EXECUTION_PLAN_DENIED",
        workloadId,
        actorId: actor.id,
        projectId: project.id,
        details: { reasons: planDecision.reasons }
      });

      return {
        workloadId,
        status: record.status,
        result: "deny",
        policyDecision: planDecision,
        executionPlan,
        record
      };
    }

    await this.auditStore.append({
      type: "SANDBOX_EXECUTION_PLANNED",
      workloadId,
      actorId: actor.id,
      projectId: project.id,
      details: { lane: executionPlan.lane, queueName: executionPlan.queueName }
    });

    const expiresAt = executionPlan.lifecycle.expiresAt;
    const record = await this.workloadStore.create({
      id: workloadId,
      name: manifest.metadata.name,
      owner: manifest.metadata.owner,
      project: manifest.metadata.project,
      actorId: actor.id,
      lane: executionPlan.lane,
      status: "planned",
      manifestJson: manifest,
      policyDecisionJson: policyDecision,
      executionPlanJson: executionPlan,
      providerExecutionId: null,
      artifactBucket: executionPlan.artifacts.bucket,
      artifactPrefix: executionPlan.artifacts.prefix,
      logGroup: executionPlan.logs.logGroup,
      logStream: null,
      createdAt: now.toISOString(),
      expiresAt,
      updatedAt: now.toISOString()
    });

    const submission = await this.adapter.submit(executionPlan);

    const submitted = await this.workloadStore.update(workloadId, {
      status: "submitted",
      providerExecutionId: submission.providerExecutionId,
      submittedAt: this.clock().toISOString()
    });

    await this.auditStore.append({
      type: "SANDBOX_WORKLOAD_PROVIDER_SUBMITTED",
      workloadId,
      actorId: actor.id,
      projectId: project.id,
      details: { providerExecutionId: submission.providerExecutionId }
    });

    return {
      workloadId,
      status: submitted.status,
      result: "allow",
      policyDecision,
      executionPlan,
      providerExecutionId: submission.providerExecutionId,
      record: submitted
    };
  }

  async getWorkload(id) {
    return this.workloadStore.get(id);
  }

  async listWorkloads(filter = {}) {
    return this.workloadStore.list(filter);
  }

  async cancel({ actor, workloadId }) {
    const record = await this.workloadStore.get(workloadId);
    if (!record) {
      return { result: "not_found" };
    }

    if (!canCancel(actor, record)) {
      return {
        result: "deny",
        reasons: ["Actor cannot cancel this workload."]
      };
    }

    if (record.providerExecutionId) {
      await this.adapter.cancel(record.providerExecutionId);
    }

    const cancelled = await this.workloadStore.update(workloadId, {
      status: "cancelled",
      finishedAt: this.clock().toISOString()
    });

    await this.auditStore.append({
      type: "SANDBOX_WORKLOAD_CANCELLED",
      workloadId,
      actorId: actor.id,
      projectId: record.project,
      details: {}
    });

    return {
      result: "cancelled",
      record: cancelled
    };
  }

  async syncStatus(workloadId) {
    const record = await this.workloadStore.get(workloadId);
    if (!record || !record.providerExecutionId) {
      return record;
    }

    if (TERMINAL_STATUSES.has(record.status)) return record;

    const providerStatus = await this.adapter.getStatus(record.providerExecutionId);
    const mapped = mapProviderStatus(providerStatus);

    if (mapped !== record.status) {
      await this.auditStore.append({
        type: "SANDBOX_WORKLOAD_STATUS_SYNCED",
        workloadId,
        actorId: record.actorId,
        projectId: record.project,
        details: { providerStatus, status: mapped }
      });

      return this.workloadStore.update(workloadId, {
        status: mapped,
        startedAt: mapped === "running" && !record.startedAt ? this.clock().toISOString() : record.startedAt,
        finishedAt: ["succeeded", "failed", "cancelled"].includes(mapped) ? this.clock().toISOString() : record.finishedAt
      });
    }

    return record;
  }

  async getLogs(workloadId) {
    const record = await this.workloadStore.get(workloadId);
    if (!record || !record.providerExecutionId) {
      return [];
    }
    return this.adapter.getLogs(record.providerExecutionId);
  }

  async getAudit(workloadId) {
    return this.auditStore.list({ workloadId });
  }

  async syncWorkload(workloadId) {
    return this.syncStatus(workloadId);
  }

  async syncActive() {
    const all = await this.workloadStore.list({});
    const active = all.filter(
      (record) => ACTIVE_STATUSES.includes(record.status) && record.providerExecutionId
    );
    const results = [];
    for (const record of active) {
      try {
        const updated = await this.syncStatus(record.id);
        results.push(updated);
      } catch (err) {
        console.error(`syncActive: failed to sync workload ${record.id}:`, err);
      }
    }
    return results;
  }

  async forceMockComplete({ workloadId, outcome, reason }) {
    if (outcome !== "succeeded" && outcome !== "failed") {
      return { result: "invalid_outcome" };
    }
    const record = await this.workloadStore.get(workloadId);
    if (!record) return { result: "not_found" };
    if (!record.providerExecutionId) return { result: "not_running" };
    if (typeof this.adapter.markSucceeded !== "function") return { result: "unsupported" };

    if (outcome === "succeeded") {
      await this.adapter.markSucceeded(record.providerExecutionId);
    } else {
      await this.adapter.markFailed(record.providerExecutionId, reason);
    }

    const updated = await this.syncStatus(workloadId);
    return { result: "ok", record: updated };
  }

  async cleanupExpired() {
    const now = this.clock();
    const expired = await this.workloadStore.findExpiredActive(now);
    const results = [];

    for (const record of expired) {
      if (record.providerExecutionId) {
        await this.adapter.cancel(record.providerExecutionId);
      }

      const updated = await this.workloadStore.update(record.id, {
        status: "expired",
        finishedAt: now.toISOString()
      });

      await this.auditStore.append({
        type: "SANDBOX_WORKLOAD_EXPIRED",
        workloadId: record.id,
        actorId: record.actorId,
        projectId: record.project,
        details: { expiresAt: record.expiresAt }
      });

      results.push(updated);
    }

    return results;
  }

  async createTerminalRecord({ workloadId, actor, project, rawManifest, status, policyDecision, executionPlan, now }) {
    const expiresAt = addHours(now, 1).toISOString();
    return this.workloadStore.create({
      id: workloadId,
      name: rawManifest?.metadata?.name ?? "invalid-workload",
      owner: rawManifest?.metadata?.owner ?? project.ownerTeam,
      project: rawManifest?.metadata?.project ?? project.id,
      actorId: actor.id,
      lane: executionPlan?.lane ?? null,
      status,
      manifestJson: rawManifest,
      policyDecisionJson: policyDecision,
      executionPlanJson: executionPlan ?? null,
      providerExecutionId: null,
      artifactBucket: executionPlan?.artifacts?.bucket ?? null,
      artifactPrefix: executionPlan?.artifacts?.prefix ?? null,
      logGroup: executionPlan?.logs?.logGroup ?? null,
      logStream: null,
      createdAt: now.toISOString(),
      expiresAt,
      updatedAt: now.toISOString()
    });
  }
}

function canCancel(actor, record) {
  if (actor.role === "platform_admin") return true;
  if (actor.role === "maintainer" && actor.team === record.owner) return true;
  return actor.id === record.actorId;
}

export function mapProviderStatus(providerStatus) {
  switch (providerStatus) {
    // AWS Batch uppercase statuses
    case "STARTING":
    case "RUNNING":
    case "running":
      return "running";
    case "SUCCEEDED":
    case "succeeded":
      return "succeeded";
    case "FAILED":
    case "failed":
      return "failed";
    case "CANCELLED":
    case "cancelled":
      return "cancelled";
    // AWS Batch pre-run statuses — all map to submitted
    case "SUBMITTED":
    case "PENDING":
    case "RUNNABLE":
    default:
      return "submitted";
  }
}
