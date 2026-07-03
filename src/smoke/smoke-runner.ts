#!/usr/bin/env node
/**
 * Smoke runner — proves one real AWS Batch job through the full product path.
 *
 * Run as:
 *   SANDBOX_ADAPTER=aws-batch \
 *   AWS_REGION=... \
 *   SANDBOX_AWS_BATCH_JOB_QUEUE=... \
 *   SANDBOX_AWS_BATCH_JOB_ROLE_ARN=... \
 *   SANDBOX_AWS_BATCH_EXECUTION_ROLE_ARN=... \
 *   SANDBOX_AWS_LOG_GROUP=... \
 *   SANDBOX_ARTIFACT_BUCKET=... \
 *   node src/smoke/smoke-runner.ts
 *
 * Or via npm:
 *   SANDBOX_ADAPTER=aws-batch [...env vars...] npm run smoke:aws-batch
 *
 * Exit codes:
 *   0 — workload reached "succeeded"
 *   1 — workload reached "failed", "cancelled", "expired", or timed out
 */

import { readFile } from "node:fs/promises";
import { SandboxService } from "../sandbox-service.js";
import { InMemoryWorkloadStore } from "../store/in-memory-store.js";
import { InMemoryAuditStore } from "../audit/audit-store.js";
import { createAdapter, validateAwsBatchConfig } from "../adapters/adapter-factory.js";
import { loadRuntimeConfig } from "../config/runtime-config.js";
import { defaultPolicyProfile } from "../policy/default-profile.js";
import type { Actor, Project, WorkloadStatus } from "../types.js";

const POLL_INTERVAL_MS = 5_000;
const TIMEOUT_MS = 10 * 60 * 1_000;
const TERMINAL_STATUSES = new Set<WorkloadStatus>(["succeeded", "failed", "cancelled", "expired"]);

const ACTOR: Actor = { id: "user_dev_001", role: "developer", team: "ai-platform" };
const PROJECT: Project = { id: "project-intake-os", ownerTeam: "ai-platform", sensitivity: "internal" };

function log(msg: string): void {
  console.log(`[smoke] ${msg}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  const config = loadRuntimeConfig(process.env);

  if (config.adapterType !== "aws-batch") {
    console.error("[smoke] ERROR: SANDBOX_ADAPTER must be set to aws-batch");
    console.error("[smoke] Example: SANDBOX_ADAPTER=aws-batch [...env vars] npm run smoke:aws-batch");
    process.exit(1);
  }

  const missingVars = validateAwsBatchConfig(process.env);
  if (missingVars.length > 0) {
    console.error("[smoke] ERROR: missing required environment variables:");
    for (const v of missingVars) console.error(`  ${v}`);
    process.exit(1);
  }

  log(`adapter:  ${config.adapterType}`);
  log(`region:   ${config.aws!.region}`);
  log(`queue:    ${config.aws!.batchJobQueue}`);
  log(`logGroup: ${config.aws!.logGroup}`);
  log(`bucket:   ${config.aws!.artifactBucket}`);
  log("---");

  const adapter = createAdapter(process.env);
  const service = new SandboxService({
    workloadStore: new InMemoryWorkloadStore(),
    auditStore: new InMemoryAuditStore(),
    adapter,
    policyProfile: defaultPolicyProfile,
    config
  });

  const manifest = JSON.parse(
    await readFile(new URL("../../examples/workloads/smoke-job.json", import.meta.url), "utf8")
  ) as unknown;

  log("submitting smoke-job.json...");
  const submitted = await service.submit({ actor: ACTOR, project: PROJECT, manifest });

  if (submitted.result !== "allow") {
    console.error("[smoke] ERROR: submit rejected");
    console.error(JSON.stringify(submitted, null, 2));
    process.exit(1);
  }

  const { workloadId } = submitted;
  log(`workloadId:          ${workloadId}`);
  log(`providerExecutionId: ${submitted.providerExecutionId}`);
  log(`queue (hydrated):    ${submitted.executionPlan.queueName}`);
  log(`logGroup (hydrated): ${submitted.executionPlan.logs.logGroup}`);
  log(`bucket (hydrated):   ${submitted.executionPlan.environment.SANDBOX_ARTIFACT_BUCKET}`);
  log("---");
  log(`status: ${submitted.status}`);

  // Poll until terminal
  const deadline = Date.now() + TIMEOUT_MS;
  let lastStatus: WorkloadStatus = submitted.status;

  while (!TERMINAL_STATUSES.has(lastStatus)) {
    if (Date.now() > deadline) {
      console.error(`[smoke] TIMEOUT after ${TIMEOUT_MS / 1000}s — still ${lastStatus}`);
      process.exit(1);
    }
    await sleep(POLL_INTERVAL_MS);
    const record = await service.syncWorkload(workloadId);
    if (record && record.status !== lastStatus) {
      log(`status: ${lastStatus} → ${record.status}`);
      lastStatus = record.status;
    }
  }

  log("---");

  // Audit trail
  const events = await service.getAudit(workloadId);
  log("audit trail:");
  for (const event of events) {
    console.log(`  ${event.type}`);
  }

  log("---");

  // Phase 2D: getLogs() does DescribeJobs → GetLogEvents reconstruction.
  // Returns [] if the container never started or logStreamName is not yet set.
  const record = await service.getWorkload(workloadId);
  const logs = await adapter.getLogs(record!.providerExecutionId!);
  if (logs.length === 0) {
    log("getLogs: [] (container may not have started yet, or no CloudWatch log stream)");
  } else {
    log(`getLogs: ${logs.length} lines`);
    for (const line of logs.slice(0, 20)) console.log(`  ${line}`);
  }

  log("---");
  log(`DONE — terminal status: ${lastStatus}`);

  process.exit(lastStatus === "succeeded" ? 0 : 1);
}

main().catch((err: Error) => {
  console.error("[smoke] FATAL:", err.message);
  process.exit(1);
});
