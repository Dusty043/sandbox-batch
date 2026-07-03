import type { AuditEvent, AuditEventInput, AuditFilter, AuditStore } from "../types.js";

export class InMemoryAuditStore implements AuditStore {
  private events: AuditEvent[] = [];

  async append(event: AuditEventInput): Promise<AuditEvent> {
    const next: AuditEvent = {
      id: `audit_${String(this.events.length + 1).padStart(6, "0")}`,
      createdAt: new Date().toISOString(),
      ...event
    };
    this.events.push(next);
    return { ...next };
  }

  async list(filter: AuditFilter = {}): Promise<AuditEvent[]> {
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
