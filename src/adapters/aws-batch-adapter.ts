import {
  RegisterJobDefinitionCommand,
  SubmitJobCommand,
  TerminateJobCommand,
  DescribeJobsCommand,
  JobDefinitionType,
  type BatchClient
} from "@aws-sdk/client-batch";
import { GetLogEventsCommand, type CloudWatchLogsClient } from "@aws-sdk/client-cloudwatch-logs";
import type { ExecutionPlan, SandboxAdapter, SubmitResult } from "../types.js";
import { mapProviderStatus } from "../sandbox-service.js";

interface RegisterJobDefinitionInput {
  jobDefinitionName: string;
  type: JobDefinitionType;
  platformCapabilities: string[];
  containerProperties: {
    image: string;
    command?: string[];
    resourceRequirements: Array<{ type: string; value: string }>;
    environment: Array<{ name: string; value: string }>;
    logConfiguration: {
      logDriver: string;
      options: Record<string, string>;
    };
    networkConfiguration: {
      assignPublicIp: string;
    };
    jobRoleArn?: string;
    executionRoleArn?: string;
  };
  timeout: { attemptDurationSeconds: number };
}

export function buildRegisterJobDefinitionInput(
  plan: ExecutionPlan,
  { jobRoleArn = null, executionRoleArn = null }: { jobRoleArn?: string | null; executionRoleArn?: string | null } = {}
): RegisterJobDefinitionInput {
  return {
    jobDefinitionName: `sandbox-${plan.workloadId}`,
    type: JobDefinitionType.Container,
    platformCapabilities: ["FARGATE"],
    containerProperties: {
      image: plan.imageUri,
      ...(plan.command.length > 0 ? { command: plan.command } : {}),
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
      // ponytail: compute env subnets are public-with-IGW but have no NAT/no logs VPC endpoint,
      // so the task needs a public IP to reach CloudWatch Logs/ECR/Docker Hub at all.
      networkConfiguration: { assignPublicIp: "ENABLED" },
      ...(jobRoleArn ? { jobRoleArn } : {}),
      ...(executionRoleArn ? { executionRoleArn } : {})
    },
    // ponytail: tags omitted — batch:TagResource not in submitter policy; add when tagging is needed
    timeout: { attemptDurationSeconds: plan.lifecycle.timeoutSeconds }
  };
}

export function buildSubmitJobInput(plan: ExecutionPlan, jobDefinitionArn: string) {
  return {
    jobName: `sandbox-${plan.workloadId}`,
    jobQueue: plan.queueName,
    jobDefinition: jobDefinitionArn
  };
}

export class AwsBatchAdapter implements SandboxAdapter {
  private batchClient: BatchClient;
  private logsClient: CloudWatchLogsClient;
  private jobRoleArn: string | null;
  private executionRoleArn: string | null;
  // AWS Batch has no "cancelled" status — jobs terminate as FAILED after TerminateJob.
  // Track intent locally so getStatus() can return "cancelled" for jobs we cancelled.
  private _cancelled: Set<string> = new Set();

  constructor({
    batchClient,
    logsClient,
    jobRoleArn = null,
    executionRoleArn = null
  }: {
    batchClient: BatchClient;
    logsClient: CloudWatchLogsClient;
    jobRoleArn?: string | null;
    executionRoleArn?: string | null;
  }) {
    this.batchClient = batchClient;
    this.logsClient = logsClient;
    this.jobRoleArn = jobRoleArn;
    this.executionRoleArn = executionRoleArn;
  }

  async submit(plan: ExecutionPlan): Promise<SubmitResult> {
    const { jobDefinitionArn } = await this.batchClient.send(
      new RegisterJobDefinitionCommand(buildRegisterJobDefinitionInput(plan, {
        jobRoleArn: this.jobRoleArn,
        executionRoleArn: this.executionRoleArn
      }) as any)
    );
    const { jobId } = await this.batchClient.send(
      new SubmitJobCommand(buildSubmitJobInput(plan, jobDefinitionArn!))
    );
    return { providerExecutionId: jobId!, status: "submitted" };
  }

  async cancel(providerExecutionId: string): Promise<void> {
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

  async getStatus(providerExecutionId: string): Promise<string> {
    if (this._cancelled.has(providerExecutionId)) return "cancelled";
    const { jobs } = await this.batchClient.send(
      new DescribeJobsCommand({ jobs: [providerExecutionId] })
    );
    if (!jobs || jobs.length === 0) return "unknown";
    return mapProviderStatus(jobs[0].status ?? "");
  }

  async getLogs(providerExecutionId: string): Promise<string[]> {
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
