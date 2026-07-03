import test from "node:test";
import assert from "node:assert/strict";
import { hydratePlan } from "../src/planner/plan-hydrator.js";
import type { ExecutionPlan, RuntimeConfig } from "../src/types.js";

const BASE_PLAN: ExecutionPlan = {
  workloadId: "sw_testplan0001",
  lane: "aws-batch",
  queueName: "sandbox-dev-tiny",
  imageUri: "public.ecr.aws/amazonlinux/amazonlinux:latest",
  command: ["echo", "ok"],
  resources: { preset: "tiny", vcpus: 0.25, cpuUnits: 256, memoryMiB: 512 },
  environment: {
    SANDBOX_WORKLOAD_ID: "sw_testplan0001",
    SANDBOX_ARTIFACT_BUCKET: "company-sandbox-artifacts"
  },
  secrets: [],
  network: { exposure: "none", ports: [], subnetSelector: "sandbox-isolated", securityGroupSelector: "sandbox-no-ingress", assignPublicIp: false },
  logs: { logGroup: "/sandbox/workloads", logStreamPrefix: "sw_testplan0001", retentionDays: 14 },
  artifacts: { bucket: "company-sandbox-artifacts", prefix: "project-intake-os/sw_testplan0001/", collectPaths: [], retentionDays: 7 },
  lifecycle: { ttlHours: 1, maxRuntimeMinutes: 5, retryAttempts: 0, timeoutSeconds: 300, expiresAt: "2026-06-17T01:00:00.000Z" },
  tags: { ManagedBy: "sandbox-execution-layer", SandboxWorkloadId: "sw_testplan0001" }
};

const AWS_CONFIG: RuntimeConfig = {
  adapterType: "aws-batch",
  aws: {
    region: "ap-southeast-1",
    batchJobQueue: "real-batch-queue",
    jobRoleArn: "arn:aws:iam::123:role/job-role",
    executionRoleArn: "arn:aws:iam::123:role/exec-role",
    logGroup: "/prod/workloads",
    artifactBucket: "real-artifacts-bucket"
  }
};

// --- no-op cases ---

test("hydratePlan returns the source plan unchanged when config is null", () => {
  const result = hydratePlan(BASE_PLAN, null);
  assert.strictEqual(result, BASE_PLAN);
});

test("hydratePlan returns the source plan unchanged when config.aws is null", () => {
  const result = hydratePlan(BASE_PLAN, { adapterType: "mock", aws: null });
  assert.strictEqual(result, BASE_PLAN);
});

// --- overrides ---

test("hydratePlan overrides queueName from config.aws.batchJobQueue", () => {
  const result = hydratePlan(BASE_PLAN, AWS_CONFIG);
  assert.equal(result.queueName, "real-batch-queue");
});

test("hydratePlan overrides logs.logGroup from config.aws.logGroup", () => {
  const result = hydratePlan(BASE_PLAN, AWS_CONFIG);
  assert.equal(result.logs.logGroup, "/prod/workloads");
});

test("hydratePlan preserves other logs fields", () => {
  const result = hydratePlan(BASE_PLAN, AWS_CONFIG);
  assert.equal(result.logs.logStreamPrefix, BASE_PLAN.logs.logStreamPrefix);
  assert.equal(result.logs.retentionDays, BASE_PLAN.logs.retentionDays);
});

test("hydratePlan overrides artifacts.bucket from config.aws.artifactBucket", () => {
  const result = hydratePlan(BASE_PLAN, AWS_CONFIG);
  assert.equal(result.artifacts.bucket, "real-artifacts-bucket");
});

test("hydratePlan preserves other artifacts fields", () => {
  const result = hydratePlan(BASE_PLAN, AWS_CONFIG);
  assert.equal(result.artifacts.prefix, BASE_PLAN.artifacts.prefix);
  assert.deepEqual(result.artifacts.collectPaths, BASE_PLAN.artifacts.collectPaths);
});

test("hydratePlan overrides SANDBOX_ARTIFACT_BUCKET in environment", () => {
  const result = hydratePlan(BASE_PLAN, AWS_CONFIG);
  assert.equal(result.environment.SANDBOX_ARTIFACT_BUCKET, "real-artifacts-bucket");
});

test("hydratePlan preserves other environment vars", () => {
  const result = hydratePlan(BASE_PLAN, AWS_CONFIG);
  assert.equal(result.environment.SANDBOX_WORKLOAD_ID, BASE_PLAN.environment.SANDBOX_WORKLOAD_ID);
});

// --- immutability ---

test("hydratePlan does not mutate queueName on the source plan", () => {
  hydratePlan(BASE_PLAN, AWS_CONFIG);
  assert.equal(BASE_PLAN.queueName, "sandbox-dev-tiny");
});

test("hydratePlan does not mutate logs on the source plan", () => {
  hydratePlan(BASE_PLAN, AWS_CONFIG);
  assert.equal(BASE_PLAN.logs.logGroup, "/sandbox/workloads");
});

test("hydratePlan does not mutate artifacts on the source plan", () => {
  hydratePlan(BASE_PLAN, AWS_CONFIG);
  assert.equal(BASE_PLAN.artifacts.bucket, "company-sandbox-artifacts");
});

test("hydratePlan does not mutate environment on the source plan", () => {
  hydratePlan(BASE_PLAN, AWS_CONFIG);
  assert.equal(BASE_PLAN.environment.SANDBOX_ARTIFACT_BUCKET, "company-sandbox-artifacts");
});

// --- pass-through of unaffected plan fields ---

test("hydratePlan preserves workloadId, lane, imageUri, command", () => {
  const result = hydratePlan(BASE_PLAN, AWS_CONFIG);
  assert.equal(result.workloadId, BASE_PLAN.workloadId);
  assert.equal(result.lane, BASE_PLAN.lane);
  assert.equal(result.imageUri, BASE_PLAN.imageUri);
  assert.deepEqual(result.command, BASE_PLAN.command);
});

test("hydratePlan preserves resources", () => {
  const result = hydratePlan(BASE_PLAN, AWS_CONFIG);
  assert.deepEqual(result.resources, BASE_PLAN.resources);
});

test("hydratePlan preserves lifecycle", () => {
  const result = hydratePlan(BASE_PLAN, AWS_CONFIG);
  assert.deepEqual(result.lifecycle, BASE_PLAN.lifecycle);
});
