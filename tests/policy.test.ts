import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { validateAndNormalizeManifest } from "../src/domain/manifest.js";
import { evaluateSandboxPolicies } from "../src/policy/engine.js";
import { defaultPolicyProfile } from "../src/policy/default-profile.js";
import type { Actor, Project, Manifest, PolicyProfile } from "../src/types.js";

const actor: Actor = { id: "user_dev_001", role: "developer", team: "ai-platform" };
const project: Project = { id: "project-intake-os", ownerTeam: "ai-platform", sensitivity: "internal" };

async function loadManifest(name: string): Promise<Manifest> {
  const raw = JSON.parse(
    await readFile(new URL(`../examples/workloads/${name}`, import.meta.url), "utf8")
  ) as unknown;
  const validation = validateAndNormalizeManifest(raw);
  assert.equal(validation.ok, true);
  if (!validation.ok) throw new Error("fixture validation failed");
  return validation.manifest;
}

test("small job is allowed", async () => {
  const manifest = await loadManifest("small-job.json");
  const decision = evaluateSandboxPolicies({ actor, project, manifest });

  assert.equal(decision.result, "allow");
  assert.deepEqual(decision.reasons, []);
});

test("private network requires approval", async () => {
  const manifest = await loadManifest("private-network-approval.json");
  const decision = evaluateSandboxPolicies({ actor, project, manifest });

  assert.equal(decision.result, "requires_approval");
  assert.ok(decision.reasons.some((reason) => reason.includes("private")));
});

test("public service is denied", async () => {
  const manifest = await loadManifest("denied-public-network.json");
  const decision = evaluateSandboxPolicies({ actor, project, manifest });

  assert.equal(decision.result, "deny");
  assert.ok(decision.reasons.some((reason) => reason.includes("public")));
  assert.ok(decision.reasons.some((reason) => reason.includes("service")));
});

test("oversized TTL and retention are mutations", async () => {
  const manifest = await loadManifest("mutated-ttl.json");
  const decision = evaluateSandboxPolicies({ actor, project, manifest });

  assert.equal(decision.result, "mutate");
  assert.ok(decision.patches.some((patch) => patch.path === "/spec/lifecycle/ttlHours"));
  assert.ok(decision.patches.some((patch) => patch.path === "/spec/artifacts/retentionDays"));
});

test("smoke job is allowed through policy", async () => {
  const manifest = await loadManifest("smoke-job.json");
  const decision = evaluateSandboxPolicies({ actor, project, manifest });

  assert.equal(
    decision.result,
    "allow",
    `expected allow, got: ${decision.result} — ${decision.reasons.join("; ")}`
  );
});

test("actor outside project owner team is denied", async () => {
  const manifest = await loadManifest("small-job.json");
  const outsider: Actor = { id: "user_other", role: "developer", team: "other-team" };
  const decision = evaluateSandboxPolicies({ actor: outsider, project, manifest });

  assert.equal(decision.result, "deny");
  assert.ok(decision.reasons.some((reason) => reason.includes("does not own")));
});

test("medium preset requires approval by default", async () => {
  const manifest = await loadManifest("medium-preset.json");
  const decision = evaluateSandboxPolicies({ actor, project, manifest });

  assert.equal(decision.result, "requires_approval");
  assert.ok(decision.reasons.some((reason) => reason.includes("medium")));
});

test("medium preset is auto-approved for a trusted team", async () => {
  const manifest = await loadManifest("medium-preset.json");
  const profile: PolicyProfile = {
    ...defaultPolicyProfile,
    approval: {
      ...defaultPolicyProfile.approval,
      autoApprove: { resourcePresets: [{ preset: "medium", teams: ["ai-platform"] }] }
    }
  };

  const decision = evaluateSandboxPolicies({ actor, project, manifest, profile });

  assert.equal(decision.result, "allow");
  const presetResult = decision.policyResults.find((r) => r.policy === "resourcePresetPolicy");
  assert.ok(presetResult!.reasons.some((reason) => reason.includes("auto-approved")));
});

test("medium preset auto-approve does not apply to a non-trusted team", async () => {
  const manifest = await loadManifest("medium-preset.json");
  const profile: PolicyProfile = {
    ...defaultPolicyProfile,
    approval: {
      ...defaultPolicyProfile.approval,
      autoApprove: { resourcePresets: [{ preset: "medium", teams: ["some-other-team"] }] }
    }
  };

  const decision = evaluateSandboxPolicies({ actor, project, manifest, profile });

  assert.equal(decision.result, "requires_approval");
});

test("medium preset is auto-approved for a trusted role", async () => {
  const manifest = await loadManifest("medium-preset.json");
  const seniorDev: Actor = { id: "user_senior_001", role: "senior_developer", team: "ai-platform" };
  const profile: PolicyProfile = {
    ...defaultPolicyProfile,
    approval: {
      ...defaultPolicyProfile.approval,
      autoApprove: { resourcePresets: [{ preset: "medium", roles: ["senior_developer"] }] }
    }
  };

  const decision = evaluateSandboxPolicies({ actor: seniorDev, project, manifest, profile });

  assert.equal(decision.result, "allow");
});
