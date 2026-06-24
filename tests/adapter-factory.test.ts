import test from "node:test";
import assert from "node:assert/strict";
import { createAdapter, validateAwsBatchConfig, REQUIRED_AWS_BATCH_VARS } from "../src/adapters/adapter-factory.js";
import { MockSandboxAdapter } from "../src/adapters/mock-adapter.js";
import { AwsBatchAdapter } from "../src/adapters/aws-batch-adapter.js";

const FULL_AWS_BATCH_ENV = {
  SANDBOX_ADAPTER: "aws-batch",
  AWS_REGION: "ap-southeast-1",
  SANDBOX_AWS_BATCH_JOB_QUEUE: "sandbox-dev-small",
  SANDBOX_AWS_BATCH_JOB_ROLE_ARN: "arn:aws:iam::123456789012:role/sandbox-job-role",
  SANDBOX_AWS_BATCH_EXECUTION_ROLE_ARN: "arn:aws:iam::123456789012:role/sandbox-exec-role",
  SANDBOX_AWS_LOG_GROUP: "/sandbox/workloads",
  SANDBOX_ARTIFACT_BUCKET: "company-sandbox-artifacts"
};

// --- default (mock) ---

test("createAdapter returns MockSandboxAdapter when SANDBOX_ADAPTER is not set", () => {
  const adapter = createAdapter({});
  assert.ok(adapter instanceof MockSandboxAdapter);
});

test("createAdapter returns MockSandboxAdapter when SANDBOX_ADAPTER=mock", () => {
  const adapter = createAdapter({ SANDBOX_ADAPTER: "mock" });
  assert.ok(adapter instanceof MockSandboxAdapter);
});

test("mock is the safe default — no env vars required", () => {
  assert.doesNotThrow(() => createAdapter({}));
});

// --- aws-batch happy path ---

test("createAdapter returns AwsBatchAdapter when fully configured", () => {
  const adapter = createAdapter(FULL_AWS_BATCH_ENV);
  assert.ok(adapter instanceof AwsBatchAdapter);
});

test("createAdapter does not throw when all aws-batch vars are set", () => {
  assert.doesNotThrow(() => createAdapter(FULL_AWS_BATCH_ENV));
});

// --- aws-batch config validation ---

test("createAdapter throws when SANDBOX_ADAPTER=aws-batch and all config is missing", () => {
  assert.throws(
    () => createAdapter({ SANDBOX_ADAPTER: "aws-batch" }),
    /SANDBOX_ADAPTER=aws-batch requires/
  );
});

test("createAdapter error lists each missing variable by name", () => {
  let err: Error | undefined;
  try {
    createAdapter({ SANDBOX_ADAPTER: "aws-batch", AWS_REGION: "us-east-1" });
  } catch (e) {
    err = e as Error;
  }
  assert.ok(err, "should have thrown");
  assert.ok(err.message.includes("SANDBOX_AWS_BATCH_JOB_QUEUE"), err.message);
  assert.ok(err.message.includes("SANDBOX_AWS_BATCH_JOB_ROLE_ARN"), err.message);
  assert.ok(err.message.includes("SANDBOX_AWS_BATCH_EXECUTION_ROLE_ARN"), err.message);
  assert.ok(err.message.includes("SANDBOX_AWS_LOG_GROUP"), err.message);
  assert.ok(err.message.includes("SANDBOX_ARTIFACT_BUCKET"), err.message);
});

// --- validateAwsBatchConfig ---

test("validateAwsBatchConfig returns empty array when all vars are present", () => {
  const missing = validateAwsBatchConfig(FULL_AWS_BATCH_ENV);
  assert.deepEqual(missing, []);
});

test("validateAwsBatchConfig returns names of all missing vars", () => {
  const missing = validateAwsBatchConfig({ AWS_REGION: "us-east-1" });
  for (const v of REQUIRED_AWS_BATCH_VARS) {
    if (v === "AWS_REGION") continue;
    assert.ok(missing.includes(v), `expected "${v}" in missing list, got: ${missing.join(", ")}`);
  }
});

test("validateAwsBatchConfig does not report vars that are set", () => {
  const missing = validateAwsBatchConfig({ AWS_REGION: "us-east-1" });
  assert.ok(!missing.includes("AWS_REGION"), "AWS_REGION should not appear in missing list");
});

// --- unknown adapter type ---

test("createAdapter throws for unknown SANDBOX_ADAPTER value", () => {
  assert.throws(
    () => createAdapter({ SANDBOX_ADAPTER: "ecs-fargate" }),
    /Unknown SANDBOX_ADAPTER/
  );
});

test("createAdapter error includes the invalid value", () => {
  let err: Error | undefined;
  try {
    createAdapter({ SANDBOX_ADAPTER: "bogus-adapter" });
  } catch (e) {
    err = e as Error;
  }
  assert.ok(err, "should have thrown");
  assert.ok(err.message.includes("bogus-adapter"), err.message);
});
