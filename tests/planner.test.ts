import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { validateAndNormalizeManifest } from "../src/domain/manifest.js";
import { buildExecutionPlan, authorizeExecutionPlan } from "../src/planner/execution-plan.js";
import type { Actor, Project, Manifest } from "../src/types.js";

const actor: Actor = { id: "user_dev_001", role: "developer", team: "ai-platform" };
const project: Project = { id: "project-intake-os", ownerTeam: "ai-platform", sensitivity: "internal" };

const raw = JSON.parse(
  await readFile(new URL("../examples/workloads/small-job.json", import.meta.url), "utf8")
) as unknown;
const _valResult = validateAndNormalizeManifest(raw);
if (!_valResult.ok) throw new Error("small-job.json fixture failed validation");
const manifest: Manifest = _valResult.manifest;

test("planner maps manifest into an aws-batch execution plan", () => {
  const now = new Date("2026-06-16T00:00:00.000Z");
  const plan = buildExecutionPlan({ workloadId: "sw_test123", actor, project, manifest, now });

  assert.equal(plan.lane, "aws-batch");
  assert.equal(plan.queueName, "sandbox-dev-small");
  assert.equal(plan.resources.memoryMiB, 1024);
  assert.equal(plan.network.assignPublicIp, false);
  assert.equal(plan.tags.SandboxWorkloadId, "sw_test123");
  assert.equal(plan.lifecycle.expiresAt, "2026-06-16T04:00:00.000Z");
});

test("plan authorization allows a safe generated plan", () => {
  const plan = buildExecutionPlan({ workloadId: "sw_test123", actor, project, manifest, now: new Date("2026-06-16T00:00:00.000Z") });
  const decision = authorizeExecutionPlan({ actor, plan });

  assert.equal(decision.result, "allow");
});

test("plan authorization denies public exposure", () => {
  const plan = buildExecutionPlan({ workloadId: "sw_test123", actor, project, manifest, now: new Date("2026-06-16T00:00:00.000Z") });
  plan.network.exposure = "public";
  const decision = authorizeExecutionPlan({ actor, plan });

  assert.equal(decision.result, "deny");
  assert.ok(decision.reasons.some((reason) => reason.includes("public")));
});
