import type { PolicyProfile } from "../types.js";

export const defaultPolicyProfile: PolicyProfile = {
  name: "standard-dev-job-runner",
  allowedImagePrefixes: [
    "123456789.dkr.ecr.ap-southeast-1.amazonaws.com/",
    "company-sandbox.example/ecr/",
    // Public ECR Gallery — allowed for smoke tests and approved public base images.
    // Immutable tags only; :latest still requires approval.
    "public.ecr.aws/",
    // Docker Hub — smoke test images only; use immutable tags.
    "docker.io/pxm03/"
  ],
  selfServe: {
    workloadTypes: ["job"],
    resourcePresets: ["tiny", "small"],
    networkExposures: ["none"],
    persistenceModes: ["ephemeral", "artifact"],
    maxTtlHours: 24,
    maxRuntimeMinutes: 240,
    maxRetryAttempts: 1,
    maxArtifactRetentionDays: 14,
    maxLogRetentionDays: 14
  },
  approval: {
    resourcePresets: ["medium"],
    networkExposures: ["private"],
    ttlHoursAbove: 24,
    secrets: true,
    mutableLatestTag: true,
    // ponytail: empty until trusted teams/roles are known — populate once the
    // actor directory (SANDBOX_API_KEYS) exists, e.g.:
    // { resourcePresets: [{ preset: "medium", teams: ["ai-platform"] }] }
    autoApprove: { resourcePresets: [] }
  },
  hardDeny: {
    workloadTypes: ["service", "scheduled", "crashbox"],
    resourcePresets: ["large"],
    networkExposures: ["public"],
    persistenceModes: ["volume"],
    privileged: true,
    hostMounts: true,
    maxAbsoluteTtlHours: 168,
    maxAbsoluteRuntimeMinutes: 1440
  }
};
