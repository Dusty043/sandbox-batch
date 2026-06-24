import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { validateAndNormalizeManifest } from "../src/domain/manifest.js";
import { buildExecutionPlan, RESOURCE_PRESETS } from "../src/planner/execution-plan.js";
import type { ExecutionPlan, ResourcePreset } from "../src/types.js";

const REQUIRED_PLAN_KEYS: (keyof ExecutionPlan)[] = [
  "workloadId", "lane", "queueName", "imageUri", "command",
  "resources", "environment", "secrets", "network",
  "logs", "artifacts", "lifecycle", "tags"
];

const REQUIRED_TAGS = [
  "ManagedBy", "SandboxWorkloadId", "Owner", "Project",
  "Actor", "ExecutionLane", "TTL"
];

const WORKLOAD_ID = "sw_fixturetest0001";
const NOW = new Date("2026-06-17T00:00:00.000Z");
const ACTOR = { id: "user_fixture", role: "developer", team: "ai-platform" };
const PROJECT = { id: "project-fixture", ownerTeam: "ai-platform" };

async function buildPlanForPreset(preset: ResourcePreset): Promise<ExecutionPlan> {
  const raw = JSON.parse(
    await readFile(new URL("../examples/workloads/small-job.json", import.meta.url), "utf8")
  ) as unknown;
  const overridden = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  (overridden.spec as Record<string, unknown>).resources = { preset };

  const result = validateAndNormalizeManifest(overridden);
  assert.ok(
    result.ok,
    `Manifest validation failed for preset "${preset}": ${JSON.stringify(result.ok ? [] : result.errors)}`
  );
  if (!result.ok) throw new Error();
  return buildExecutionPlan({ workloadId: WORKLOAD_ID, actor: ACTOR, project: PROJECT, manifest: result.manifest, now: NOW });
}

// --- shape tests (run for each preset) ---

for (const preset of ["tiny", "small", "medium"] as ResourcePreset[]) {
  test(`execution plan shape is complete for preset "${preset}"`, async () => {
    const plan = await buildPlanForPreset(preset);
    for (const key of REQUIRED_PLAN_KEYS) {
      assert.ok(key in plan, `plan is missing key: ${key}`);
    }
  });

  test(`required tags are present and truthy for preset "${preset}"`, async () => {
    const plan = await buildPlanForPreset(preset);
    for (const tag of REQUIRED_TAGS) {
      assert.ok(plan.tags[tag], `tag "${tag}" is missing or falsy`);
    }
  });

  test(`SANDBOX_WORKLOAD_ID is injected into environment for preset "${preset}"`, async () => {
    const plan = await buildPlanForPreset(preset);
    assert.equal(plan.environment.SANDBOX_WORKLOAD_ID, WORKLOAD_ID);
  });

  test(`SANDBOX_ARTIFACT_BUCKET is injected into environment for preset "${preset}"`, async () => {
    const plan = await buildPlanForPreset(preset);
    assert.ok(
      typeof plan.environment.SANDBOX_ARTIFACT_BUCKET === "string" &&
        plan.environment.SANDBOX_ARTIFACT_BUCKET.length > 0,
      "SANDBOX_ARTIFACT_BUCKET must be a non-empty string"
    );
  });

  test(`expiresAt is an ISO string in the future for preset "${preset}"`, async () => {
    const plan = await buildPlanForPreset(preset);
    assert.ok(typeof plan.lifecycle.expiresAt === "string", "expiresAt must be a string");
    const expires = new Date(plan.lifecycle.expiresAt);
    assert.ok(!isNaN(expires.getTime()), "expiresAt must be a valid date");
    assert.ok(expires.getTime() > NOW.getTime(), "expiresAt must be in the future relative to now");
  });
}

// --- per-preset resource values ---

test("tiny preset maps to correct queue and memory", async () => {
  const plan = await buildPlanForPreset("tiny");
  assert.equal(plan.queueName, RESOURCE_PRESETS.tiny.queue);
  assert.equal(plan.resources.memoryMiB, RESOURCE_PRESETS.tiny.memoryMiB);
  assert.equal(plan.resources.vcpus, RESOURCE_PRESETS.tiny.vcpus);
});

test("small preset maps to correct queue and memory", async () => {
  const plan = await buildPlanForPreset("small");
  assert.equal(plan.queueName, RESOURCE_PRESETS.small.queue);
  assert.equal(plan.resources.memoryMiB, RESOURCE_PRESETS.small.memoryMiB);
  assert.equal(plan.resources.vcpus, RESOURCE_PRESETS.small.vcpus);
});

test("medium preset maps to correct queue and memory", async () => {
  const plan = await buildPlanForPreset("medium");
  assert.equal(plan.queueName, RESOURCE_PRESETS.medium.queue);
  assert.equal(plan.resources.memoryMiB, RESOURCE_PRESETS.medium.memoryMiB);
  assert.equal(plan.resources.vcpus, RESOURCE_PRESETS.medium.vcpus);
});

// --- lane ---

test("job workload type maps to aws-batch lane", async () => {
  const plan = await buildPlanForPreset("small");
  assert.equal(plan.lane, "aws-batch");
});

// --- tags identity ---

test("SandboxWorkloadId tag matches workloadId", async () => {
  const plan = await buildPlanForPreset("small");
  assert.equal(plan.tags.SandboxWorkloadId, WORKLOAD_ID);
});

test("Actor tag matches actor id", async () => {
  const plan = await buildPlanForPreset("small");
  assert.equal(plan.tags.Actor, ACTOR.id);
});

test("ManagedBy tag is set to sandbox-execution-layer", async () => {
  const plan = await buildPlanForPreset("small");
  assert.equal(plan.tags.ManagedBy, "sandbox-execution-layer");
});
