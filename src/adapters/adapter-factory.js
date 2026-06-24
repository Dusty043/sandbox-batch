import { MockSandboxAdapter } from "./mock-adapter.js";
import { AwsBatchAdapter } from "./aws-batch-adapter.js";
import { BatchClient } from "@aws-sdk/client-batch";
import { CloudWatchLogsClient } from "@aws-sdk/client-cloudwatch-logs";

export const REQUIRED_AWS_BATCH_VARS = [
  "AWS_REGION",
  "SANDBOX_AWS_BATCH_JOB_QUEUE",
  "SANDBOX_AWS_BATCH_JOB_ROLE_ARN",
  "SANDBOX_AWS_BATCH_EXECUTION_ROLE_ARN",
  "SANDBOX_AWS_LOG_GROUP",
  "SANDBOX_ARTIFACT_BUCKET"
];

// Returns the names of any missing required variables. Empty array = config is valid.
export function validateAwsBatchConfig(env) {
  return REQUIRED_AWS_BATCH_VARS.filter((name) => !env[name]);
}

// createAdapter(env) is the single entry point for adapter construction.
// Defaults to mock — real AWS is never activated unless SANDBOX_ADAPTER=aws-batch is
// explicitly set alongside all required config vars.
export function createAdapter(env = process.env) {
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
        jobRoleArn: env.SANDBOX_AWS_BATCH_JOB_ROLE_ARN,
        executionRoleArn: env.SANDBOX_AWS_BATCH_EXECUTION_ROLE_ARN
      });
    }

    default:
      throw new Error(
        `Unknown SANDBOX_ADAPTER value: "${adapterType}". Valid values: mock, aws-batch`
      );
  }
}
