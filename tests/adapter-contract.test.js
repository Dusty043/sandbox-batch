import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { MockSandboxAdapter } from "../src/adapters/mock-adapter.js";
import { AwsBatchAdapter } from "../src/adapters/aws-batch-adapter.js";
import {
  RegisterJobDefinitionCommand,
  SubmitJobCommand,
  TerminateJobCommand,
  DescribeJobsCommand
} from "@aws-sdk/client-batch";
import { GetLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs";
import { validateAndNormalizeManifest } from "../src/domain/manifest.js";
import { buildExecutionPlan } from "../src/planner/execution-plan.js";

// "submitted" is valid: AWS Batch jobs sit in SUBMITTED/PENDING/RUNNABLE before running
const VALID_STATUSES = new Set(["submitted", "running", "succeeded", "failed", "cancelled", "unknown"]);

async function buildTestPlan(workloadId = "sw_contracttest0001") {
  const raw = JSON.parse(
    await readFile(new URL("../examples/workloads/small-job.json", import.meta.url), "utf8")
  );
  const { manifest } = validateAndNormalizeManifest(raw);
  return buildExecutionPlan({
    workloadId,
    actor: { id: "user_test", role: "developer", team: "ai-platform" },
    project: { id: "project-test", ownerTeam: "ai-platform" },
    manifest,
    now: new Date("2026-06-17T00:00:00.000Z")
  });
}

// ---------------------------------------------------------------------------
// Fake clients for AwsBatchAdapter contract tests
// ---------------------------------------------------------------------------

class FakeBatchClient {
  constructor() {
    this.jobs = new Map(); // jobId -> { status: string }
    this._defCounter = 0;
    this._jobCounter = 0;
  }

  async send(command) {
    if (command instanceof RegisterJobDefinitionCommand) {
      return {
        jobDefinitionArn: `arn:aws:batch:us-east-1:123456789012:job-definition/${command.input.jobDefinitionName}:${++this._defCounter}`
      };
    }
    if (command instanceof SubmitJobCommand) {
      const jobId = `fake-job-${++this._jobCounter}`;
      // Include a fake logStreamName so getLogs() can discover the stream
      this.jobs.set(jobId, {
        status: "SUBMITTED",
        logStreamName: `sandbox/${command.input.jobName}/${jobId}/0`
      });
      return { jobId };
    }
    if (command instanceof TerminateJobCommand) {
      const job = this.jobs.get(command.input.jobId);
      // Real Batch throws for unknown jobs — adapter's cancel() must catch this
      if (!job) throw new Error(`FakeBatchClient: unknown job ${command.input.jobId}`);
      job.status = "FAILED";
      return {};
    }
    if (command instanceof DescribeJobsCommand) {
      const jobs = command.input.jobs
        .map(id => {
          const job = this.jobs.get(id);
          if (!job) return null;
          return {
            jobId: id,
            status: job.status,
            container: {
              logStreamName: job.logStreamName,
              logConfiguration: {
                logDriver: "awslogs",
                options: { "awslogs-group": "/sandbox/workloads" }
              }
            }
          };
        })
        .filter(Boolean);
      return { jobs };
    }
    throw new Error(`FakeBatchClient: unhandled command ${command.constructor.name}`);
  }
}

// FakeLogsClient handles GetLogEventsCommand for Phase 2D log stream reconstruction.
class FakeLogsClient {
  async send(command) {
    if (command instanceof GetLogEventsCommand) {
      return {
        events: [
          { message: "sandbox workload id=sw_contracttest0001" },
          { message: "artifact bucket=company-sandbox-artifacts" },
          { message: "ok" }
        ]
      };
    }
    throw new Error(`FakeLogsClient: unhandled command ${command.constructor.name}`);
  }
}

// ---------------------------------------------------------------------------
// Parameterized contract suite
// ---------------------------------------------------------------------------

/**
 * runAdapterContract — parameterized contract suite.
 * Run against MockSandboxAdapter now. Usage for real adapter:
 *   runAdapterContract("AwsBatchAdapter", () => new AwsBatchAdapter({ batchClient: ..., logsClient: ... }));
 *
 * NOTE: submit(plan) may perform multiple provider calls internally
 * (e.g. RegisterJobDefinition + SubmitJob for AWS Batch). The contract
 * only constrains inputs/outputs, not provider call count.
 */
function runAdapterContract(adapterName, createAdapter) {
  const prefix = `${adapterName} contract`;

  test(`${prefix}: submit() returns a non-empty providerExecutionId`, async () => {
    const adapter = createAdapter();
    const plan = await buildTestPlan();
    const result = await adapter.submit(plan);
    assert.ok(typeof result.providerExecutionId === "string" && result.providerExecutionId.length > 0,
      "providerExecutionId must be a non-empty string");
  });

  test(`${prefix}: submit() returns a status field`, async () => {
    const adapter = createAdapter();
    const plan = await buildTestPlan();
    const result = await adapter.submit(plan);
    assert.ok(typeof result.status === "string", "submit() must return a status string");
  });

  test(`${prefix}: cancel() on unknown id does not throw`, async () => {
    const adapter = createAdapter();
    await assert.doesNotReject(() => adapter.cancel("unknown-exec-id"));
  });

  test(`${prefix}: getStatus() on unknown id returns "unknown"`, async () => {
    const adapter = createAdapter();
    const status = await adapter.getStatus("unknown-exec-id");
    assert.equal(status, "unknown");
  });

  test(`${prefix}: getLogs() on unknown id returns empty array`, async () => {
    const adapter = createAdapter();
    const logs = await adapter.getLogs("unknown-exec-id");
    assert.ok(Array.isArray(logs) && logs.length === 0,
      "getLogs() on unknown id must return []");
  });

  test(`${prefix}: getStatus() after submit() returns a valid status`, async () => {
    const adapter = createAdapter();
    const plan = await buildTestPlan();
    const { providerExecutionId } = await adapter.submit(plan);
    const status = await adapter.getStatus(providerExecutionId);
    assert.ok(VALID_STATUSES.has(status),
      `getStatus() returned "${status}", expected one of: ${[...VALID_STATUSES].join(", ")}`);
  });

  test(`${prefix}: getLogs() after submit() returns array of strings`, async () => {
    const adapter = createAdapter();
    const plan = await buildTestPlan();
    const { providerExecutionId } = await adapter.submit(plan);
    const logs = await adapter.getLogs(providerExecutionId);
    assert.ok(Array.isArray(logs), "getLogs() must return an array");
    assert.ok(logs.every((entry) => typeof entry === "string"),
      "every log entry must be a string");
  });

  test(`${prefix}: cancel() after submit() does not throw`, async () => {
    const adapter = createAdapter();
    const plan = await buildTestPlan();
    const { providerExecutionId } = await adapter.submit(plan);
    await assert.doesNotReject(() => adapter.cancel(providerExecutionId));
  });

  test(`${prefix}: getStatus() after cancel() returns "cancelled"`, async () => {
    const adapter = createAdapter();
    const plan = await buildTestPlan();
    const { providerExecutionId } = await adapter.submit(plan);
    await adapter.cancel(providerExecutionId);
    const status = await adapter.getStatus(providerExecutionId);
    assert.equal(status, "cancelled");
  });
}

// ---------------------------------------------------------------------------
// Run contract against both adapters
// ---------------------------------------------------------------------------

runAdapterContract("MockSandboxAdapter", () => new MockSandboxAdapter());

runAdapterContract("AwsBatchAdapter", () => new AwsBatchAdapter({
  batchClient: new FakeBatchClient(),
  logsClient: new FakeLogsClient()
}));
