export class InMemoryAuditStore {
  constructor() {
    this.events = [];
  }

  async append(event) {
    const next = {
      id: `audit_${String(this.events.length + 1).padStart(6, "0")}`,
      createdAt: new Date().toISOString(),
      ...event
    };
    this.events.push(next);
    return { ...next };
  }

  async list(filter = {}) {
    let events = [...this.events];

    if (filter.workloadId) {
      events = events.filter((event) => event.workloadId === filter.workloadId);
    }

    if (filter.type) {
      events = events.filter((event) => event.type === filter.type);
    }

    return events.map((event) => ({ ...event }));
  }
}
