export class MockSandboxAdapter {
  constructor() {
    this.executions = new Map();
  }

  async submit(plan) {
    const providerExecutionId = `mock:${plan.workloadId}`;
    this.executions.set(providerExecutionId, {
      providerExecutionId,
      workloadId: plan.workloadId,
      status: "running",
      submittedAt: new Date().toISOString(),
      plan,
      logs: [
        `[mock] submitted workload ${plan.workloadId}`,
        `[mock] lane=${plan.lane} queue=${plan.queueName}`,
        `[mock] image=${plan.imageUri}`
      ]
    });

    return {
      providerExecutionId,
      status: "submitted"
    };
  }

  async cancel(providerExecutionId) {
    const execution = this.executions.get(providerExecutionId);
    if (!execution) {
      return;
    }
    execution.status = "cancelled";
    execution.cancelledAt = new Date().toISOString();
    execution.logs.push(`[mock] cancelled ${execution.workloadId}`);
  }

  async getStatus(providerExecutionId) {
    const execution = this.executions.get(providerExecutionId);
    if (!execution) {
      return "unknown";
    }
    return execution.status;
  }

  async getLogs(providerExecutionId) {
    const execution = this.executions.get(providerExecutionId);
    if (!execution) {
      return [];
    }
    return execution.logs;
  }

  async markSucceeded(providerExecutionId) {
    const execution = this.executions.get(providerExecutionId);
    if (!execution) return;
    execution.status = "succeeded";
    execution.finishedAt = new Date().toISOString();
    execution.logs.push(`[mock] succeeded ${execution.workloadId}`);
  }

  async markFailed(providerExecutionId, reason = "mock failure") {
    const execution = this.executions.get(providerExecutionId);
    if (!execution) return;
    execution.status = "failed";
    execution.finishedAt = new Date().toISOString();
    execution.logs.push(`[mock] failed ${execution.workloadId}: ${reason}`);
  }
}
