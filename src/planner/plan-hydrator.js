// hydratePlan returns a new plan with runtime config values applied.
// For mock (config.aws === null), the source plan is returned unchanged.
// This is a pure function — it never mutates the source plan.
export function hydratePlan(plan, config) {
  if (!config?.aws) return plan;

  const { batchJobQueue, logGroup, artifactBucket } = config.aws;

  return {
    ...plan,
    queueName: batchJobQueue ?? plan.queueName,
    logs: { ...plan.logs, logGroup: logGroup ?? plan.logs.logGroup },
    artifacts: { ...plan.artifacts, bucket: artifactBucket ?? plan.artifacts.bucket },
    environment: {
      ...plan.environment,
      SANDBOX_ARTIFACT_BUCKET: artifactBucket ?? plan.environment.SANDBOX_ARTIFACT_BUCKET
    }
  };
}
