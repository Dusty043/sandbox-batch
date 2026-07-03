import type { WorkloadRecord, WorkloadFilter, WorkloadStore } from "../types.js";

export class InMemoryWorkloadStore implements WorkloadStore {
  private records: Map<string, WorkloadRecord> = new Map();

  async create(record: WorkloadRecord): Promise<WorkloadRecord> {
    if (this.records.has(record.id)) {
      throw new Error(`Workload already exists: ${record.id}`);
    }
    this.records.set(record.id, deepClone(record));
    return deepClone(record);
  }

  async get(id: string): Promise<WorkloadRecord | null> {
    const record = this.records.get(id);
    return record ? deepClone(record) : null;
  }

  async list(filter: WorkloadFilter = {}): Promise<WorkloadRecord[]> {
    let records = Array.from(this.records.values());

    if (filter.project) {
      records = records.filter((record) => record.project === filter.project);
    }

    if (filter.actorId) {
      records = records.filter((record) => record.actorId === filter.actorId);
    }

    if (filter.status) {
      records = records.filter((record) => record.status === filter.status);
    }

    return records.map(deepClone);
  }

  async update(id: string, patch: Partial<WorkloadRecord>): Promise<WorkloadRecord> {
    const current = this.records.get(id);
    if (!current) {
      throw new Error(`Workload not found: ${id}`);
    }
    const next: WorkloadRecord = { ...current, ...deepClone(patch), updatedAt: new Date().toISOString() };
    this.records.set(id, next);
    return deepClone(next);
  }

  async findExpiredActive(now: Date = new Date()): Promise<WorkloadRecord[]> {
    const active = ["submitted", "planned", "running"];
    return Array.from(this.records.values())
      .filter((record) => active.includes(record.status))
      .filter((record) => record.expiresAt && new Date(record.expiresAt) <= now)
      .map(deepClone);
  }
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
