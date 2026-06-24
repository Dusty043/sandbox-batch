// loadRuntimeConfig returns a validated struct from env.
// This is the single source of truth for what's configured at runtime.
// Downstream code reads config fields — not process.env directly.
export function loadRuntimeConfig(env = process.env) {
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
