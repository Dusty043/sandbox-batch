import {
  RegisterJobDefinitionCommand,
  SubmitJobCommand,
  TerminateJobCommand,
  DescribeJobsCommand
} from "@aws-sdk/client-batch";
import { GetLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs";
import { mapProviderStatus } from "../sandbox-service.js";

export function buildRegisterJobDefinitionInput(plan, { jobRoleArn = null, executionRoleArn = null } = {}) {
  return {
    jobDefinitionName: `sandbox-${plan.workloadId}`,
    type: "container",
    containerProperties: {
      image: plan.imageUri,
      command: plan.command,
      resourceRequirements: [
        { type: "VCPU", value: String(plan.resources.vcpus) },
        { type: "MEMORY", value: String(plan.resources.memoryMiB) }
      ],
      environment: Object.entries(plan.environment).map(([name, value]) => ({
        name,
        value: String(value)
      })),
      logConfiguration: {
        logDriver: "awslogs",
        options: {
          "awslogs-group": plan.logs.logGroup,
          "awslogs-stream-prefix": plan.logs.logStreamPrefix
        }
      },
      ...(jobRoleArn ? { jobRoleArn } : {}),
      ...(executionRoleArn ? { executionRoleArn } : {})
    },
    tags: plan.tags,
    timeout: { attemptDurationSeconds: plan.lifecycle.timeoutSeconds }
  };
}

export function buildSubmitJobInput(plan, jobDefinitionArn) {
  return {
    jobName: `sandbox-${plan.workloadId}`,
    jobQueue: plan.queueName,
    jobDefinition: jobDefinitionArn,
    tags: plan.tags
  };
}

export class AwsBatchAdapter {
  constructor({ batchClient, logsClient, jobRoleArn = null, executionRoleArn = null }) {
    this.batchClient = batchClient;
    this.logsClient = logsClient;
    this.jobRoleArn = jobRoleArn;
    this.executionRoleArn = executionRoleArn;
    // AWS Batch has no "cancelled" status — jobs terminate as FAILED after TerminateJob.
    // Track intent locally so getStatus() can return "cancelled" for jobs we cancelled.
    this._cancelled = new Set();
  }

  async submit(plan) {
    const { jobDefinitionArn } = await this.batchClient.send(
      new RegisterJobDefinitionCommand(
        buildRegisterJobDefinitionInput(plan, {
          jobRoleArn: this.jobRoleArn,
          executionRoleArn: this.executionRoleArn
        })
      )
    );
    const { jobId } = await this.batchClient.send(
      new SubmitJobCommand(buildSubmitJobInput(plan, jobDefinitionArn))
    );
    return { providerExecutionId: jobId, status: "submitted" };
  }

  async cancel(providerExecutionId) {
    this._cancelled.add(providerExecutionId);
    try {
      await this.batchClient.send(
        new TerminateJobCommand({
          jobId: providerExecutionId,
          reason: "Cancelled by sandbox runtime"
        })
      );
    } catch {
      // Must not throw on unknown or already-terminal jobs
    }
  }

  async getStatus(providerExecutionId) {
    if (this._cancelled.has(providerExecutionId)) return "cancelled";
    const { jobs } = await this.batchClient.send(
      new DescribeJobsCommand({ jobs: [providerExecutionId] })
    );
    if (!jobs || jobs.length === 0) return "unknown";
    return mapProviderStatus(jobs[0].status);
  }

  async getLogs(providerExecutionId) {
    if (this._cancelled.has(providerExecutionId)) return [];

    const { jobs } = await this.batchClient.send(
      new DescribeJobsCommand({ jobs: [providerExecutionId] })
    );
    if (!jobs || jobs.length === 0) return [];

    // AWS Batch sets container.logStreamName once the container starts.
    // Before that point (SUBMITTED/PENDING/RUNNABLE) this field is absent.
    const logStreamName = jobs[0].container?.logStreamName;
    if (!logStreamName) return [];

    const logGroupName =
      jobs[0].container?.logConfiguration?.options?.["awslogs-group"] ??
      "/sandbox/workloads";

    try {
      const { events } = await this.logsClient.send(
        new GetLogEventsCommand({ logGroupName, logStreamName, startFromHead: true })
      );
      return (events ?? []).map((e) => e.message ?? "");
    } catch {
      return [];
    }
  }
}
