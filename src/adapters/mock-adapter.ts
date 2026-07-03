import type { ExecutionPlan, SandboxAdapter, SubmitResult } from "../types.js";

interface MockExecution {
  providerExecutionId: string;
  workloadId: string;
  status: string;
  submittedAt: string;
  plan: ExecutionPlan;
  logs: string[];
  cancelledAt?: string;
  finishedAt?: string;
}

export class MockSandboxAdapter implements SandboxAdapter {
  private executions: Map<string, MockExecution> = new Map();

  async submit(plan: ExecutionPlan): Promise<SubmitResult> {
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

  async cancel(providerExecutionId: string): Promise<void> {
    const execution = this.executions.get(providerExecutionId);
    if (!execution) {
      return;
    }
    execution.status = "cancelled";
    execution.cancelledAt = new Date().toISOString();
    execution.logs.push(`[mock] cancelled ${execution.workloadId}`);
  }

  async getStatus(providerExecutionId: string): Promise<string> {
    const execution = this.executions.get(providerExecutionId);
    if (!execution) {
      return "unknown";
    }
    return execution.status;
  }

  async getLogs(providerExecutionId: string): Promise<string[]> {
    const execution = this.executions.get(providerExecutionId);
    if (!execution) {
      return [];
    }
    return execution.logs;
  }

  async markSucceeded(providerExecutionId: string): Promise<void> {
    const execution = this.executions.get(providerExecutionId);
    if (!execution) return;
    execution.status = "succeeded";
    execution.finishedAt = new Date().toISOString();
    execution.logs.push(`[mock] succeeded ${execution.workloadId}`);
  }

  async markFailed(providerExecutionId: string, reason = "mock failure"): Promise<void> {
    const execution = this.executions.get(providerExecutionId);
    if (!execution) return;
    execution.status = "failed";
    execution.finishedAt = new Date().toISOString();
    execution.logs.push(`[mock] failed ${execution.workloadId}: ${reason}`);
  }
}
