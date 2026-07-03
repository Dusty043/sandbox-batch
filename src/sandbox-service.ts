import type {
  Actor,
  AuditStore,
  ExecutionPlan,
  Manifest,
  PolicyDecision,
  PolicyProfile,
  Project,
  RuntimeConfig,
  SandboxAdapter,
  SubmissionReport,
  WorkloadRecord,
  WorkloadStatus,
  WorkloadStore
} from "./types.js";
import { validateAndNormalizeManifest } from "./domain/manifest.js";
import { evaluateSandboxPolicies, applyPolicyMutations } from "./policy/engine.js";
import { buildExecutionPlan, authorizeExecutionPlan } from "./planner/execution-plan.js";
import { hydratePlan } from "./planner/plan-hydrator.js";
import { createWorkloadId } from "./util/id.js";
import { addHours } from "./util/time.js";

const ACTIVE_STATUSES: WorkloadStatus[] = ["submitted", "planned", "running"];

// Terminal statuses cannot be overwritten by a sync call.
// If the provider reports a different status for a terminal workload,
// the service layer ignores it — the sandbox decision stands.
const TERMINAL_STATUSES = new Set<WorkloadStatus>(["succeeded", "failed", "cancelled", "expired", "policy_denied"]);

// Caps how often getSubmissionReport re-queries the provider. Without this,
// N open browser tabs each polling /report every 3s would mean N provider
// status calls per poll interval, for as long as the job runs.
const REPORT_STALENESS_MS = 10_000;

interface SandboxServiceOptions {
  workloadStore: WorkloadStore;
  auditStore: AuditStore;
  adapter: SandboxAdapter;
  policyProfile?: PolicyProfile;
  clock?: () => Date;
  config?: RuntimeConfig | null;
}

export class SandboxService {
  private workloadStore: WorkloadStore;
  private auditStore: AuditStore;
  private adapter: SandboxAdapter;
  private policyProfile: PolicyProfile | undefined;
  public clock: () => Date;
  private config: RuntimeConfig | null;

  constructor({
    workloadStore,
    auditStore,
    adapter,
    policyProfile,
    clock = () => new Date(),
    config = null
  }: SandboxServiceOptions) {
    this.workloadStore = workloadStore;
    this.auditStore = auditStore;
    this.adapter = adapter;
    this.policyProfile = policyProfile;
    this.clock = clock;
    this.config = config;
  }

  async dryRun({ actor, project, manifest: rawManifest }: { actor: Actor; project: Project; manifest: unknown }) {
    const validation = validateAndNormalizeManifest(rawManifest);
    if (!validation.ok) {
      return {
        result: "invalid" as const,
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

  async submit({
    actor,
    project,
    manifest: rawManifest,
    autoApplyMutations = true
  }: {
    actor: Actor;
    project: Project;
    manifest: unknown;
    autoApplyMutations?: boolean;
  }) {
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
        rawManifest: null,
        status: "policy_denied",
        policyDecision: {
          result: "deny",
          reasons: validation.errors.map((e) => `${e.path}: ${e.message}`),
          patches: [],
          policyResults: []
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
        result: "invalid" as const,
        validationErrors: validation.errors,
        record
      };
    }

    let manifest: Manifest = validation.manifest;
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
        result: "deny" as const,
        policyDecision,
        record
      };
    }

    if (policyDecision.result === "requires_approval" || policyDecision.result === "mutate") {
      const status: WorkloadStatus = policyDecision.result === "requires_approval" ? "pending_approval" : "policy_mutation_required";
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
        policyDecision: planDecision as unknown as PolicyDecision,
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
        result: "deny" as const,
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
      result: "allow" as const,
      policyDecision,
      executionPlan,
      providerExecutionId: submission.providerExecutionId,
      record: submitted
    };
  }

  async getWorkload(id: string): Promise<WorkloadRecord | null> {
    return this.workloadStore.get(id);
  }

  async listWorkloads(filter = {}): Promise<WorkloadRecord[]> {
    return this.workloadStore.list(filter);
  }

  async cancel({ actor, workloadId }: { actor: Actor; workloadId: string }) {
    const record = await this.workloadStore.get(workloadId);
    if (!record) {
      return { result: "not_found" as const };
    }

    if (!canCancel(actor, record)) {
      return {
        result: "deny" as const,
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
      result: "cancelled" as const,
      record: cancelled
    };
  }

  // A pending_approval record is terminal with no stored execution plan (the
  // manifest never got past the policy gate), so approving re-runs the
  // plan/dispatch steps from submit() rather than "resuming" anything.
  async approve({ actor, workloadId }: { actor: Actor; workloadId: string }) {
    const record = await this.workloadStore.get(workloadId);
    if (!record) {
      return { result: "not_found" as const };
    }

    if (record.status !== "pending_approval") {
      return {
        result: "invalid_state" as const,
        reasons: [`Workload is '${record.status}', not pending_approval.`]
      };
    }

    if (!canApprove(actor)) {
      return {
        result: "deny" as const,
        reasons: ["Actor is not authorized to approve workloads."]
      };
    }

    const manifest = record.manifestJson;
    if (!manifest) {
      return { result: "invalid_state" as const, reasons: ["Workload has no manifest to approve."] };
    }

    const now = this.clock();
    const project: Project = { id: record.project, ownerTeam: record.owner };

    await this.auditStore.append({
      type: "SANDBOX_WORKLOAD_APPROVED",
      workloadId,
      actorId: actor.id,
      projectId: record.project,
      details: { approvedBy: actor.id, submittedBy: record.actorId }
    });

    const executionPlan = hydratePlan(
      buildExecutionPlan({ workloadId, actor, project, manifest, now }),
      this.config
    );

    const planDecision = authorizeExecutionPlan({ actor, plan: executionPlan });
    if (planDecision.result !== "allow") {
      const denied = await this.workloadStore.update(workloadId, {
        status: "policy_denied",
        policyDecisionJson: planDecision as unknown as PolicyDecision,
        executionPlanJson: executionPlan,
        finishedAt: now.toISOString()
      });

      await this.auditStore.append({
        type: "SANDBOX_EXECUTION_PLAN_DENIED",
        workloadId,
        actorId: actor.id,
        projectId: record.project,
        details: { reasons: planDecision.reasons }
      });

      return { result: "deny" as const, reasons: planDecision.reasons, record: denied };
    }

    await this.auditStore.append({
      type: "SANDBOX_EXECUTION_PLANNED",
      workloadId,
      actorId: actor.id,
      projectId: record.project,
      details: { lane: executionPlan.lane, queueName: executionPlan.queueName }
    });

    await this.workloadStore.update(workloadId, {
      status: "planned",
      lane: executionPlan.lane,
      executionPlanJson: executionPlan,
      artifactBucket: executionPlan.artifacts.bucket,
      artifactPrefix: executionPlan.artifacts.prefix,
      logGroup: executionPlan.logs.logGroup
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
      projectId: record.project,
      details: { providerExecutionId: submission.providerExecutionId }
    });

    return {
      result: "allow" as const,
      executionPlan,
      providerExecutionId: submission.providerExecutionId,
      record: submitted
    };
  }

  // maxStaleMs exists for callers with no background sync loop of their own
  // (e.g. a serverless getSubmissionReport on every poll) — it caps how often
  // a single record re-queries the provider, regardless of how many callers
  // ask at once. Omit it for callers that already control their own cadence
  // (syncActive's loop, an explicit manual sync).
  async syncStatus(workloadId: string, opts: { maxStaleMs?: number } = {}): Promise<WorkloadRecord | null> {
    const record = await this.workloadStore.get(workloadId);
    if (!record || !record.providerExecutionId) {
      return record;
    }

    if (TERMINAL_STATUSES.has(record.status)) return record;

    if (opts.maxStaleMs !== undefined) {
      const ageMs = this.clock().getTime() - new Date(record.updatedAt).getTime();
      if (ageMs < opts.maxStaleMs) return record;
    }

    const providerStatus = await this.adapter.getStatus(record.providerExecutionId);
    const mapped = mapProviderStatus(providerStatus) as WorkloadStatus;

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
        finishedAt: (["succeeded", "failed", "cancelled"] as WorkloadStatus[]).includes(mapped) ? this.clock().toISOString() : record.finishedAt
      });
    }

    return record;
  }

  async getLogs(workloadId: string): Promise<string[]> {
    const record = await this.workloadStore.get(workloadId);
    if (!record || !record.providerExecutionId) {
      return [];
    }
    return this.adapter.getLogs(record.providerExecutionId);
  }

  async getAudit(workloadId: string) {
    return this.auditStore.list({ workloadId });
  }

  async getSubmissionReport(workloadId: string): Promise<SubmissionReport | null> {
    const record = await this.syncStatus(workloadId, { maxStaleMs: REPORT_STALENESS_MS });
    if (!record) return null;

    const [timeline, logs] = await Promise.all([
      this.auditStore.list({ workloadId }),
      record.providerExecutionId ? this.adapter.getLogs(record.providerExecutionId) : Promise.resolve([])
    ]);

    return {
      workloadId: record.id,
      submittedBy: record.actorId,
      project: record.project,
      status: record.status,
      manifest: record.manifestJson,
      policyDecision: record.policyDecisionJson,
      providerExecutionId: record.providerExecutionId,
      createdAt: record.createdAt,
      submittedAt: record.submittedAt,
      startedAt: record.startedAt,
      finishedAt: record.finishedAt,
      timeline,
      logs
    };
  }

  async syncWorkload(workloadId: string): Promise<WorkloadRecord | null> {
    return this.syncStatus(workloadId);
  }

  async syncActive(): Promise<WorkloadRecord[]> {
    const all = await this.workloadStore.list({});
    const active = all.filter(
      (record) => ACTIVE_STATUSES.includes(record.status) && record.providerExecutionId
    );
    const results: WorkloadRecord[] = [];
    for (const record of active) {
      try {
        const updated = await this.syncStatus(record.id);
        if (updated) results.push(updated);
      } catch (err) {
        console.error(`syncActive: failed to sync workload ${record.id}:`, err);
      }
    }
    return results;
  }

  async forceMockComplete({
    workloadId,
    outcome,
    reason
  }: {
    workloadId: string;
    outcome: string;
    reason?: string;
  }) {
    if (outcome !== "succeeded" && outcome !== "failed") {
      return { result: "invalid_outcome" as const };
    }
    const record = await this.workloadStore.get(workloadId);
    if (!record) return { result: "not_found" as const };
    if (!record.providerExecutionId) return { result: "not_running" as const };
    const mockAdapter = this.adapter as { markSucceeded?: (id: string) => Promise<void>; markFailed?: (id: string, reason?: string) => Promise<void> };
    if (typeof mockAdapter.markSucceeded !== "function") return { result: "unsupported" as const };

    if (outcome === "succeeded") {
      await mockAdapter.markSucceeded(record.providerExecutionId);
    } else {
      await mockAdapter.markFailed!(record.providerExecutionId, reason);
    }

    const updated = await this.syncStatus(workloadId);
    return { result: "ok" as const, record: updated };
  }

  async cleanupExpired(): Promise<WorkloadRecord[]> {
    const now = this.clock();
    const expired = await this.workloadStore.findExpiredActive(now);
    const results: WorkloadRecord[] = [];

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

  private async createTerminalRecord({
    workloadId,
    actor,
    project,
    rawManifest,
    status,
    policyDecision,
    executionPlan,
    now
  }: {
    workloadId: string;
    actor: Actor;
    project: Project;
    rawManifest: Manifest | null;
    status: WorkloadStatus;
    policyDecision: PolicyDecision;
    executionPlan?: ExecutionPlan;
    now: Date;
  }): Promise<WorkloadRecord> {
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

function canCancel(actor: Actor, record: WorkloadRecord): boolean {
  if (actor.role === "platform_admin") return true;
  if (actor.role === "maintainer" && actor.team === record.owner) return true;
  return actor.id === record.actorId;
}

function canApprove(actor: Actor): boolean {
  return actor.role === "platform_admin" || actor.role === "approver";
}

export function mapProviderStatus(providerStatus: string | undefined): string {
  switch (providerStatus) {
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
