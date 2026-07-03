import { MockSandboxAdapter } from "./mock-adapter.js";
import { AwsBatchAdapter } from "./aws-batch-adapter.js";
import { BatchClient } from "@aws-sdk/client-batch";
import { CloudWatchLogsClient } from "@aws-sdk/client-cloudwatch-logs";
import type { SandboxAdapter } from "../types.js";

export const REQUIRED_AWS_BATCH_VARS = [
  "AWS_REGION",
  "SANDBOX_AWS_BATCH_JOB_QUEUE",
  "SANDBOX_AWS_BATCH_JOB_ROLE_ARN",
  "SANDBOX_AWS_BATCH_EXECUTION_ROLE_ARN",
  "SANDBOX_AWS_LOG_GROUP",
  "SANDBOX_ARTIFACT_BUCKET"
];

export function validateAwsBatchConfig(env: NodeJS.ProcessEnv): string[] {
  return REQUIRED_AWS_BATCH_VARS.filter((name) => !env[name]);
}

export function createAdapter(env: NodeJS.ProcessEnv = process.env): SandboxAdapter {
  const adapterType = env.SANDBOX_ADAPTER ?? "mock";

  switch (adapterType) {
    case "mock":
      return new MockSandboxAdapter();

    case "aws-batch": {
      const missing = validateAwsBatchConfig(env);
      if (missing.length > 0) {
        throw new Error(
          `SANDBOX_ADAPTER=aws-batch requires these environment variables to be set:\n` +
          missing.map((v) => `  ${v}`).join("\n")
        );
      }
      return new AwsBatchAdapter({
        batchClient: new BatchClient({ region: env.AWS_REGION }),
        logsClient: new CloudWatchLogsClient({ region: env.AWS_REGION }),
        jobRoleArn: env.SANDBOX_AWS_BATCH_JOB_ROLE_ARN ?? null,
        executionRoleArn: env.SANDBOX_AWS_BATCH_EXECUTION_ROLE_ARN ?? null
      });
    }

    default:
      throw new Error(
        `Unknown SANDBOX_ADAPTER value: "${adapterType}". Valid values: mock, aws-batch`
      );
  }
}
