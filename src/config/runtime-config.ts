import type { RuntimeConfig } from "../types.js";

export function loadRuntimeConfig(env: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const adapterType = env.SANDBOX_ADAPTER ?? "mock";

  if (adapterType !== "aws-batch") {
    return { adapterType, aws: null };
  }

  return {
    adapterType,
    aws: {
      region: env.AWS_REGION,
      batchJobQueue: env.SANDBOX_AWS_BATCH_JOB_QUEUE,
      jobRoleArn: env.SANDBOX_AWS_BATCH_JOB_ROLE_ARN,
      executionRoleArn: env.SANDBOX_AWS_BATCH_EXECUTION_ROLE_ARN,
      logGroup: env.SANDBOX_AWS_LOG_GROUP,
      artifactBucket: env.SANDBOX_ARTIFACT_BUCKET
    }
  };
}
