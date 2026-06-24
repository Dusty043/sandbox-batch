export class InMemoryWorkloadStore {
  constructor() {
    this.records = new Map();
  }

  async create(record) {
    if (this.records.has(record.id)) {
      throw new Error(`Workload already exists: ${record.id}`);
    }
    this.records.set(record.id, deepClone(record));
    return deepClone(record);
  }

  async get(id) {
    const record = this.records.get(id);
    return record ? deepClone(record) : null;
  }

  async list(filter = {}) {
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

  async update(id, patch) {
    const current = this.records.get(id);
    if (!current) {
      throw new Error(`Workload not found: ${id}`);
    }
    const next = { ...current, ...deepClone(patch), updatedAt: new Date().toISOString() };
    this.records.set(id, next);
    return deepClone(next);
  }

  async findExpiredActive(now = new Date()) {
    const active = ["submitted", "planned", "running"];
    return Array.from(this.records.values())
      .filter((record) => active.includes(record.status))
      .filter((record) => record.expiresAt && new Date(record.expiresAt) <= now)
      .map(deepClone);
  }
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}
