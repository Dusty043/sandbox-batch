export type WorkloadType = "job" | "service" | "scheduled" | "crashbox";
export type ResourcePreset = "tiny" | "small" | "medium" | "large";
export type NetworkExposure = "none" | "private" | "public";
export type PersistenceMode = "ephemeral" | "artifact" | "volume";

export type WorkloadStatus =
  | "planned"
  | "submitted"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "expired"
  | "policy_denied"
  | "pending_approval"
  | "policy_mutation_required";

export type PolicyOutcome = "allow" | "deny" | "requires_approval" | "mutate";

export interface ValidationError {
  path: string;
  message: string;
}

export type ValidationResult =
  | { ok: true; manifest: Manifest }
  | { ok: false; errors: ValidationError[] };

export interface ManifestPatch {
  op: "replace";
  path: string;
  value: unknown;
}

export interface SecretRef {
  name: string;
  source: string;
}

export interface ManifestMetadata {
  name: string;
  owner: string;
  project: string;
}

export interface ManifestSpec {
  type: WorkloadType;
  image: { uri: string };
  command?: string[];
  env: Record<string, string>;
  secrets: SecretRef[];
  resources: { preset: ResourcePreset };
  network: { exposure: NetworkExposure; ports: number[] };
  persistence: { mode: PersistenceMode };
  artifacts: { collect: string[]; retentionDays: number };
  logs: { retentionDays: number };
  lifecycle: { ttlHours: number; maxRuntimeMinutes: number; retryAttempts: number };
  privileged?: boolean;
  hostMounts?: string[];
}

export interface Manifest {
  apiVersion: "sandbox/v1";
  kind: "Workload";
  metadata: ManifestMetadata;
  spec: ManifestSpec;
}

export interface PolicyResult {
  policy: string;
  result: PolicyOutcome;
  reasons: string[];
  patches: ManifestPatch[];
}

export interface PolicyDecision {
  result: PolicyOutcome;
  reasons: string[];
  patches: ManifestPatch[];
  policyResults: PolicyResult[];
}

export interface PolicyProfile {
  name: string;
  allowedImagePrefixes: string[];
  selfServe: {
    workloadTypes: WorkloadType[];
    resourcePresets: ResourcePreset[];
    networkExposures: NetworkExposure[];
    persistenceModes: PersistenceMode[];
    maxTtlHours: number;
    maxRuntimeMinutes: number;
    maxRetryAttempts: number;
    maxArtifactRetentionDays: number;
    maxLogRetentionDays: number;
  };
  approval: {
    resourcePresets: ResourcePreset[];
    networkExposures: NetworkExposure[];
    ttlHoursAbove: number;
    secrets: boolean;
    mutableLatestTag: boolean;
    // Lets specific teams/roles skip the human approval step for a preset that
    // would otherwise require it. Empty/absent until trusted teams are known.
    autoApprove?: {
      resourcePresets?: Array<{ preset: ResourcePreset; teams?: string[]; roles?: string[] }>;
    };
  };
  hardDeny: {
    workloadTypes: WorkloadType[];
    resourcePresets: ResourcePreset[];
    networkExposures: NetworkExposure[];
    persistenceModes: PersistenceMode[];
    privileged: boolean;
    hostMounts: boolean;
    maxAbsoluteTtlHours: number;
    maxAbsoluteRuntimeMinutes: number;
  };
}

export interface ResourceConfig {
  preset: ResourcePreset;
  vcpus: number;
  cpuUnits: number;
  memoryMiB: number;
}

export interface ExecutionPlan {
  workloadId: string;
  lane: string;
  queueName: string;
  imageUri: string;
  command: string[];
  resources: ResourceConfig;
  environment: Record<string, string>;
  secrets: SecretRef[];
  network: {
    exposure: NetworkExposure;
    ports: number[];
    subnetSelector: string;
    securityGroupSelector: string;
    assignPublicIp: boolean;
  };
  logs: {
    logGroup: string;
    logStreamPrefix: string;
    retentionDays: number;
  };
  artifacts: {
    bucket: string;
    prefix: string;
    collectPaths: string[];
    retentionDays: number;
  };
  lifecycle: {
    ttlHours: number;
    maxRuntimeMinutes: number;
    retryAttempts: number;
    timeoutSeconds: number;
    expiresAt: string;
  };
  tags: Record<string, string>;
}

export interface WorkloadRecord {
  id: string;
  name: string;
  owner: string;
  project: string;
  actorId: string;
  lane: string | null;
  status: WorkloadStatus;
  manifestJson: Manifest | null;
  policyDecisionJson: PolicyDecision | null;
  executionPlanJson: ExecutionPlan | null;
  providerExecutionId: string | null;
  artifactBucket: string | null;
  artifactPrefix: string | null;
  logGroup: string | null;
  logStream: string | null;
  createdAt: string;
  expiresAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  submittedAt?: string;
}

export interface AuditEventInput {
  type: string;
  workloadId: string;
  actorId: string;
  projectId: string;
  details: Record<string, unknown>;
}

export interface AuditEvent extends AuditEventInput {
  id: string;
  createdAt: string;
}

// The consolidated who/what/happened view of a submission: attribution, policy
// outcome, and full status/audit timeline in one payload, so a caller doesn't
// have to piece it together from separate record/audit/logs calls.
export interface SubmissionReport {
  workloadId: string;
  submittedBy: string;
  project: string;
  status: WorkloadStatus;
  manifest: Manifest | null;
  policyDecision: PolicyDecision | null;
  providerExecutionId: string | null;
  createdAt: string;
  submittedAt?: string;
  startedAt?: string;
  finishedAt?: string;
  timeline: AuditEvent[];
  logs: string[];
}

export interface SubmitResult {
  providerExecutionId: string;
  status: string;
}

export interface SandboxAdapter {
  submit(plan: ExecutionPlan): Promise<SubmitResult>;
  cancel(providerExecutionId: string): Promise<void>;
  getStatus(providerExecutionId: string): Promise<string>;
  getLogs(providerExecutionId: string): Promise<string[]>;
}

export interface AwsConfig {
  region: string | undefined;
  batchJobQueue: string | undefined;
  jobRoleArn: string | undefined;
  executionRoleArn: string | undefined;
  logGroup: string | undefined;
  artifactBucket: string | undefined;
}

export interface RuntimeConfig {
  adapterType: string;
  aws: AwsConfig | null;
}

export interface Actor {
  id: string;
  role: string;
  team: string;
}

export interface Project {
  id: string;
  ownerTeam: string;
  sensitivity?: string;
}

export interface WorkloadFilter {
  project?: string;
  actorId?: string;
  status?: WorkloadStatus;
}

export interface AuditFilter {
  workloadId?: string;
  type?: string;
}

export interface WorkloadStore {
  create(record: WorkloadRecord): Promise<WorkloadRecord>;
  get(id: string): Promise<WorkloadRecord | null>;
  list(filter: WorkloadFilter): Promise<WorkloadRecord[]>;
  update(id: string, patch: Partial<WorkloadRecord>): Promise<WorkloadRecord>;
  findExpiredActive(now: Date): Promise<WorkloadRecord[]>;
}

export interface AuditStore {
  append(event: AuditEventInput): Promise<AuditEvent>;
  list(filter: AuditFilter): Promise<AuditEvent[]>;
}
