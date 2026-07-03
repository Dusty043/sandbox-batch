import type { AuditEvent, AuditEventInput, AuditFilter, AuditStore } from "../types.js";
import { getSql } from "./postgres-client.js";

interface AuditRow {
  id: string;
  type: string;
  workload_id: string;
  actor_id: string;
  project_id: string;
  details: unknown;
  created_at: Date;
}

function rowToEvent(row: AuditRow): AuditEvent {
  return {
    id: row.id,
    type: row.type,
    workloadId: row.workload_id,
    actorId: row.actor_id,
    projectId: row.project_id,
    details: row.details as Record<string, unknown>,
    createdAt: row.created_at.toISOString()
  };
}

export class PostgresAuditStore implements AuditStore {
  async append(event: AuditEventInput): Promise<AuditEvent> {
    const sql = getSql();
    const [row] = await sql<AuditRow[]>`
      INSERT INTO audit_events (type, workload_id, actor_id, project_id, details)
      VALUES (${event.type}, ${event.workloadId}, ${event.actorId}, ${event.projectId}, ${sql.json(event.details as any)})
      RETURNING *
    `;
    return rowToEvent(row);
  }

  // ORDER BY seq matches InMemoryAuditStore's insertion-order guarantee.
  async list(filter: AuditFilter = {}): Promise<AuditEvent[]> {
    const sql = getSql();
    const rows = await sql<AuditRow[]>`
      SELECT * FROM audit_events
      WHERE (${filter.workloadId ?? null}::text IS NULL OR workload_id = ${filter.workloadId ?? null})
        AND (${filter.type ?? null}::text IS NULL OR type = ${filter.type ?? null})
      ORDER BY seq ASC
    `;
    return rows.map(rowToEvent);
  }
}
