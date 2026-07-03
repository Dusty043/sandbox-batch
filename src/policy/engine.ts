import type { Actor, Manifest, ManifestPatch, PolicyDecision, PolicyOutcome, PolicyProfile, PolicyResult, Project } from "../types.js";
import { applyManifestPatches } from "../domain/manifest.js";
import { defaultPolicyProfile } from "./default-profile.js";

export function evaluateSandboxPolicies({
  actor,
  project,
  manifest,
  profile = defaultPolicyProfile
}: {
  actor: Actor;
  project: Project;
  manifest: Manifest;
  profile?: PolicyProfile;
}): PolicyDecision {
  const policyResults = [
    actorMustBelongToProjectPolicy({ actor, project }),
    workloadTypePolicy({ manifest, profile }),
    imagePolicy({ manifest, profile }),
    resourcePresetPolicy({ manifest, profile, actor }),
    networkPolicy({ manifest, profile }),
    persistencePolicy({ manifest, profile }),
    lifecyclePolicy({ manifest, profile }),
    retentionPolicy({ manifest, profile }),
    secretPolicy({ manifest }),
    containerSafetyPolicy({ manifest })
  ];

  return combinePolicyResults(policyResults);
}

export function combinePolicyResults(policyResults: PolicyResult[]): PolicyDecision {
  const denies = policyResults.filter((entry) => entry.result === "deny");
  if (denies.length > 0) {
    return {
      result: "deny",
      reasons: denies.flatMap((entry) => entry.reasons),
      patches: [],
      policyResults
    };
  }

  const approvals = policyResults.filter((entry) => entry.result === "requires_approval");
  if (approvals.length > 0) {
    return {
      result: "requires_approval",
      reasons: approvals.flatMap((entry) => entry.reasons),
      patches: policyResults.flatMap((entry) => entry.patches ?? []),
      policyResults
    };
  }

  const patches = policyResults.flatMap((entry) => entry.patches ?? []);
  if (patches.length > 0) {
    return {
      result: "mutate",
      reasons: policyResults.flatMap((entry) => entry.reasons ?? []),
      patches,
      policyResults
    };
  }

  return {
    result: "allow",
    reasons: [],
    patches: [],
    policyResults
  };
}

export function applyPolicyMutations(manifest: Manifest, decision: PolicyDecision): Manifest {
  if (!decision.patches || decision.patches.length === 0) {
    return manifest;
  }
  return applyManifestPatches(manifest, decision.patches);
}

function actorMustBelongToProjectPolicy({ actor, project }: { actor: Actor; project: Project }): PolicyResult {
  if (actor.role === "platform_admin") {
    return allow("actorMustBelongToProjectPolicy");
  }

  if (actor.team !== project.ownerTeam) {
    return deny("actorMustBelongToProjectPolicy", [
      `Actor team '${actor.team}' does not own project '${project.id}'.`
    ]);
  }

  return allow("actorMustBelongToProjectPolicy");
}

function workloadTypePolicy({ manifest, profile }: { manifest: Manifest; profile: PolicyProfile }): PolicyResult {
  const type = manifest.spec.type;
  if (profile.hardDeny.workloadTypes.includes(type)) {
    return deny("workloadTypePolicy", [
      `Workload type '${type}' is not supported in Phase 1.`
    ]);
  }

  if (!profile.selfServe.workloadTypes.includes(type)) {
    return requiresApproval("workloadTypePolicy", [
      `Workload type '${type}' is not self-serve.`
    ]);
  }

  return allow("workloadTypePolicy");
}

function imagePolicy({ manifest, profile }: { manifest: Manifest; profile: PolicyProfile }): PolicyResult {
  const imageUri = manifest.spec.image.uri;
  const allowed = profile.allowedImagePrefixes.some((prefix) => imageUri.startsWith(prefix));

  if (!allowed) {
    return deny("imagePolicy", [
      "Image is not from an approved registry/prefix."
    ]);
  }

  if (imageUri.endsWith(":latest")) {
    return requiresApproval("imagePolicy", [
      "Image tag ':latest' requires approval. Use an immutable tag or digest for self-serve runs."
    ]);
  }

  return allow("imagePolicy");
}

function resourcePresetPolicy({ manifest, profile, actor }: { manifest: Manifest; profile: PolicyProfile; actor: Actor }): PolicyResult {
  const preset = manifest.spec.resources.preset;

  if (profile.hardDeny.resourcePresets.includes(preset)) {
    return deny("resourcePresetPolicy", [
      `Resource preset '${preset}' is not supported in Phase 1.`
    ]);
  }

  if (profile.approval.resourcePresets.includes(preset)) {
    const autoApproveRule = profile.approval.autoApprove?.resourcePresets?.find((r) => r.preset === preset);
    const isTrusted = Boolean(
      autoApproveRule && (autoApproveRule.teams?.includes(actor.team) || autoApproveRule.roles?.includes(actor.role))
    );
    if (isTrusted) {
      return {
        policy: "resourcePresetPolicy",
        result: "allow",
        reasons: [`Resource preset '${preset}' auto-approved for trusted actor (team: ${actor.team}, role: ${actor.role}).`],
        patches: []
      };
    }
    return requiresApproval("resourcePresetPolicy", [
      `Resource preset '${preset}' requires approval.`
    ]);
  }

  if (!profile.selfServe.resourcePresets.includes(preset)) {
    return requiresApproval("resourcePresetPolicy", [
      `Resource preset '${preset}' is not self-serve.`
    ]);
  }

  return allow("resourcePresetPolicy");
}

function networkPolicy({ manifest, profile }: { manifest: Manifest; profile: PolicyProfile }): PolicyResult {
  const exposure = manifest.spec.network.exposure;

  if (profile.hardDeny.networkExposures.includes(exposure)) {
    return deny("networkPolicy", [
      `Network exposure '${exposure}' is denied in Phase 1.`
    ]);
  }

  if (profile.approval.networkExposures.includes(exposure)) {
    return requiresApproval("networkPolicy", [
      `Network exposure '${exposure}' requires approval.`
    ]);
  }

  if (!profile.selfServe.networkExposures.includes(exposure)) {
    return requiresApproval("networkPolicy", [
      `Network exposure '${exposure}' is not self-serve.`
    ]);
  }

  return allow("networkPolicy");
}

function persistencePolicy({ manifest, profile }: { manifest: Manifest; profile: PolicyProfile }): PolicyResult {
  const mode = manifest.spec.persistence.mode;

  if (profile.hardDeny.persistenceModes.includes(mode)) {
    return deny("persistencePolicy", [
      `Persistence mode '${mode}' is denied in Phase 1.`
    ]);
  }

  if (!profile.selfServe.persistenceModes.includes(mode)) {
    return requiresApproval("persistencePolicy", [
      `Persistence mode '${mode}' is not self-serve.`
    ]);
  }

  return allow("persistencePolicy");
}

function lifecyclePolicy({ manifest, profile }: { manifest: Manifest; profile: PolicyProfile }): PolicyResult {
  const patches: ManifestPatch[] = [];
  const reasons: string[] = [];
  const ttlHours = manifest.spec.lifecycle.ttlHours;
  const maxRuntimeMinutes = manifest.spec.lifecycle.maxRuntimeMinutes;
  const retryAttempts = manifest.spec.lifecycle.retryAttempts;

  if (ttlHours > profile.hardDeny.maxAbsoluteTtlHours) {
    return deny("lifecyclePolicy", [
      `TTL ${ttlHours}h exceeds absolute maximum ${profile.hardDeny.maxAbsoluteTtlHours}h.`
    ]);
  }

  if (maxRuntimeMinutes > profile.hardDeny.maxAbsoluteRuntimeMinutes) {
    return deny("lifecyclePolicy", [
      `Runtime ${maxRuntimeMinutes}m exceeds absolute maximum ${profile.hardDeny.maxAbsoluteRuntimeMinutes}m.`
    ]);
  }

  if (ttlHours > profile.selfServe.maxTtlHours) {
    patches.push({
      op: "replace",
      path: "/spec/lifecycle/ttlHours",
      value: profile.selfServe.maxTtlHours
    });
    reasons.push(`TTL was capped from ${ttlHours}h to ${profile.selfServe.maxTtlHours}h.`);
  }

  if (maxRuntimeMinutes > profile.selfServe.maxRuntimeMinutes) {
    patches.push({
      op: "replace",
      path: "/spec/lifecycle/maxRuntimeMinutes",
      value: profile.selfServe.maxRuntimeMinutes
    });
    reasons.push(`Runtime was capped from ${maxRuntimeMinutes}m to ${profile.selfServe.maxRuntimeMinutes}m.`);
  }

  if (retryAttempts > profile.selfServe.maxRetryAttempts) {
    patches.push({
      op: "replace",
      path: "/spec/lifecycle/retryAttempts",
      value: profile.selfServe.maxRetryAttempts
    });
    reasons.push(`Retry attempts were capped from ${retryAttempts} to ${profile.selfServe.maxRetryAttempts}.`);
  }

  if (patches.length > 0) {
    return mutate("lifecyclePolicy", reasons, patches);
  }

  return allow("lifecyclePolicy");
}

function retentionPolicy({ manifest, profile }: { manifest: Manifest; profile: PolicyProfile }): PolicyResult {
  const patches: ManifestPatch[] = [];
  const reasons: string[] = [];
  const artifactRetentionDays = manifest.spec.artifacts.retentionDays;
  const logRetentionDays = manifest.spec.logs.retentionDays;

  if (artifactRetentionDays > profile.selfServe.maxArtifactRetentionDays) {
    patches.push({
      op: "replace",
      path: "/spec/artifacts/retentionDays",
      value: profile.selfServe.maxArtifactRetentionDays
    });
    reasons.push(`Artifact retention was capped from ${artifactRetentionDays}d to ${profile.selfServe.maxArtifactRetentionDays}d.`);
  }

  if (logRetentionDays > profile.selfServe.maxLogRetentionDays) {
    patches.push({
      op: "replace",
      path: "/spec/logs/retentionDays",
      value: profile.selfServe.maxLogRetentionDays
    });
    reasons.push(`Log retention was capped from ${logRetentionDays}d to ${profile.selfServe.maxLogRetentionDays}d.`);
  }

  if (patches.length > 0) {
    return mutate("retentionPolicy", reasons, patches);
  }

  return allow("retentionPolicy");
}

function secretPolicy({ manifest }: { manifest: Manifest }): PolicyResult {
  const env = manifest.spec.env ?? {};
  const rawSecretFindings: string[] = [];

  for (const [key, value] of Object.entries(env)) {
    if (looksLikeSecretKey(key) || looksLikeSecretValue(value)) {
      rawSecretFindings.push(key);
    }
  }

  if (rawSecretFindings.length > 0) {
    return deny("secretPolicy", [
      `Raw secret-like env vars are not allowed in manifests: ${rawSecretFindings.join(", ")}. Use named secret references instead.`
    ]);
  }

  if ((manifest.spec.secrets ?? []).length > 0) {
    return requiresApproval("secretPolicy", [
      "Named secret references require approval until Phase 2 secret policy is wired."
    ]);
  }

  return allow("secretPolicy");
}

function containerSafetyPolicy({ manifest }: { manifest: Manifest }): PolicyResult {
  const unsafe: string[] = [];

  if (manifest.spec.privileged === true) {
    unsafe.push("privileged containers are not allowed");
  }

  if (Array.isArray(manifest.spec.hostMounts) && manifest.spec.hostMounts.length > 0) {
    unsafe.push("host mounts are not allowed");
  }

  if (unsafe.length > 0) {
    return deny("containerSafetyPolicy", unsafe);
  }

  return allow("containerSafetyPolicy");
}

function looksLikeSecretKey(key: string): boolean {
  return /(SECRET|PASSWORD|TOKEN|PRIVATE_KEY|API_KEY|ACCESS_KEY)/i.test(key);
}

function looksLikeSecretValue(value: string): boolean {
  return /^(sk-|AKIA|ghp_|xox[baprs]-)/.test(value);
}

function allow(policy: string): PolicyResult {
  return { policy, result: "allow", reasons: [], patches: [] };
}

function deny(policy: string, reasons: string[]): PolicyResult {
  return { policy, result: "deny", reasons, patches: [] };
}

function requiresApproval(policy: string, reasons: string[]): PolicyResult {
  return { policy, result: "requires_approval", reasons, patches: [] };
}

function mutate(policy: string, reasons: string[], patches: ManifestPatch[]): PolicyResult {
  return { policy, result: "mutate", reasons, patches };
}
