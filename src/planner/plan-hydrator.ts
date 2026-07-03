import type { ExecutionPlan, RuntimeConfig } from "../types.js";

export function hydratePlan(plan: ExecutionPlan, config: RuntimeConfig | null | undefined): ExecutionPlan {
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
