import type { Actor, ExecutionPlan, Manifest, Project, ResourceConfig, ResourcePreset } from "../types.js";

const RESOURCE_PRESETS: Record<ResourcePreset, Omit<ResourceConfig, "preset"> & { queue: string }> = {
  tiny: { vcpus: 0.25, cpuUnits: 256, memoryMiB: 512, queue: "sandbox-dev-tiny" },
  small: { vcpus: 0.5, cpuUnits: 512, memoryMiB: 1024, queue: "sandbox-dev-small" },
  medium: { vcpus: 1, cpuUnits: 1024, memoryMiB: 2048, queue: "sandbox-dev-medium" },
  large: { vcpus: 2, cpuUnits: 2048, memoryMiB: 4096, queue: "sandbox-dev-large" }
};

export function chooseExecutionLane(manifest: Manifest): string {
  switch (manifest.spec.type) {
    case "job":
      return "aws-batch";
    case "service":
      return "ecs-fargate-service";
    case "scheduled":
      return "eventbridge-scheduler";
    case "crashbox":
      return "ec2-crashbox";
    default:
      throw new Error(`Unsupported workload type: ${manifest.spec.type}`);
  }
}

export function buildExecutionPlan({
  workloadId,
  actor,
  project,
  manifest,
  now = new Date()
}: {
  workloadId: string;
  actor: Actor;
  project: Project;
  manifest: Manifest;
  now?: Date;
}): ExecutionPlan {
  const preset = RESOURCE_PRESETS[manifest.spec.resources.preset];
  if (!preset) {
    throw new Error(`Unknown resource preset: ${manifest.spec.resources.preset}`);
  }

  const lane = chooseExecutionLane(manifest);
  const expiresAt = new Date(now.getTime() + manifest.spec.lifecycle.ttlHours * 60 * 60 * 1000);
  const timeoutSeconds = manifest.spec.lifecycle.maxRuntimeMinutes * 60;
  const artifactPrefix = `${manifest.metadata.project}/${workloadId}/`;

  return {
    workloadId,
    lane,
    queueName: preset.queue,
    imageUri: manifest.spec.image.uri,
    command: manifest.spec.command ?? [],
    resources: {
      preset: manifest.spec.resources.preset,
      vcpus: preset.vcpus,
      cpuUnits: preset.cpuUnits,
      memoryMiB: preset.memoryMiB
    },
    environment: {
      ...manifest.spec.env,
      SANDBOX_WORKLOAD_ID: workloadId,
      SANDBOX_PROJECT: manifest.metadata.project,
      SANDBOX_OWNER: manifest.metadata.owner,
      SANDBOX_ARTIFACT_BUCKET: "company-sandbox-artifacts",
      SANDBOX_ARTIFACT_PREFIX: artifactPrefix
    },
    secrets: manifest.spec.secrets ?? [],
    network: {
      exposure: manifest.spec.network.exposure,
      ports: manifest.spec.network.ports ?? [],
      subnetSelector: manifest.spec.network.exposure === "none" ? "sandbox-isolated" : "sandbox-private",
      securityGroupSelector: manifest.spec.network.exposure === "none" ? "sandbox-no-ingress" : "sandbox-private-ingress",
      assignPublicIp: false
    },
    logs: {
      logGroup: "/sandbox/workloads",
      logStreamPrefix: workloadId,
      retentionDays: manifest.spec.logs.retentionDays
    },
    artifacts: {
      bucket: "company-sandbox-artifacts",
      prefix: artifactPrefix,
      collectPaths: manifest.spec.artifacts.collect,
      retentionDays: manifest.spec.artifacts.retentionDays
    },
    lifecycle: {
      ttlHours: manifest.spec.lifecycle.ttlHours,
      maxRuntimeMinutes: manifest.spec.lifecycle.maxRuntimeMinutes,
      retryAttempts: manifest.spec.lifecycle.retryAttempts,
      timeoutSeconds,
      expiresAt: expiresAt.toISOString()
    },
    tags: {
      ManagedBy: "sandbox-execution-layer",
      SandboxWorkloadId: workloadId,
      Owner: manifest.metadata.owner,
      Project: manifest.metadata.project,
      Actor: actor.id,
      ActorTeam: actor.team,
      ProjectOwnerTeam: project.ownerTeam,
      ExecutionLane: lane,
      Queue: preset.queue,
      TTL: expiresAt.toISOString()
    }
  };
}

export function authorizeExecutionPlan({
  actor,
  plan
}: {
  actor: Actor;
  plan: ExecutionPlan;
}): { result: "allow" | "deny"; reasons: string[] } {
  const reasons: string[] = [];

  if (plan.network.assignPublicIp !== false) {
    reasons.push("Execution plan attempted to assign a public IP.");
  }

  if (plan.network.exposure === "public") {
    reasons.push("Execution plan contains public exposure, which is denied in Phase 1.");
  }

  if (plan.resources.vcpus > 0.5 && actor.role === "developer") {
    reasons.push("Developer execution plan exceeds self-serve vCPU allowance.");
  }

  const requiredTags = ["ManagedBy", "SandboxWorkloadId", "Owner", "Project", "Actor", "ExecutionLane", "TTL"];
  for (const tag of requiredTags) {
    if (!plan.tags[tag]) {
      reasons.push(`Execution plan is missing required tag '${tag}'.`);
    }
  }

  if (!plan.lifecycle.expiresAt) {
    reasons.push("Execution plan is missing expiresAt.");
  }

  if (reasons.length > 0) {
    return { result: "deny", reasons };
  }

  return { result: "allow", reasons: [] };
}

export { RESOURCE_PRESETS };
