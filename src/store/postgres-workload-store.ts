import type { WorkloadRecord, WorkloadFilter, WorkloadStatus, WorkloadStore } from "../types.js";
import { getSql } from "./postgres-client.js";

interface WorkloadRow {
  id: string;
  name: string;
  owner: string;
  project: string;
  actor_id: string;
  lane: string | null;
  status: string;
  manifest_json: unknown;
  policy_decision_json: unknown;
  execution_plan_json: unknown;
  provider_execution_id: string | null;
  artifact_bucket: string | null;
  artifact_prefix: string | null;
  log_group: string | null;
  log_stream: string | null;
  created_at: Date;
  expires_at: Date;
  updated_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
  submitted_at: Date | null;
}

// Optional timestamps are absent-when-unset, matching InMemoryWorkloadStore —
// callers do `if (record.startedAt)` expecting undefined, never null.
function rowToRecord(row: WorkloadRow): WorkloadRecord {
  const record: WorkloadRecord = {
    id: row.id,
    name: row.name,
    owner: row.owner,
    project: row.project,
    actorId: row.actor_id,
    lane: row.lane,
    status: row.status as WorkloadStatus,
    manifestJson: row.manifest_json as WorkloadRecord["manifestJson"],
    policyDecisionJson: row.policy_decision_json as WorkloadRecord["policyDecisionJson"],
    executionPlanJson: row.execution_plan_json as WorkloadRecord["executionPlanJson"],
    providerExecutionId: row.provider_execution_id,
    artifactBucket: row.artifact_bucket,
    artifactPrefix: row.artifact_prefix,
    logGroup: row.log_group,
    logStream: row.log_stream,
    createdAt: row.created_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    updatedAt: row.updated_at.toISOString()
  };
  if (row.started_at) record.startedAt = row.started_at.toISOString();
  if (row.finished_at) record.finishedAt = row.finished_at.toISOString();
  if (row.submitted_at) record.submittedAt = row.submitted_at.toISOString();
  return record;
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "23505";
}

export class PostgresWorkloadStore implements WorkloadStore {
  async create(record: WorkloadRecord): Promise<WorkloadRecord> {
    const sql = getSql();
    try {
      const [row] = await sql<WorkloadRow[]>`
        INSERT INTO workloads (
          id, name, owner, project, actor_id, lane, status,
          manifest_json, policy_decision_json, execution_plan_json,
          provider_execution_id, artifact_bucket, artifact_prefix, log_group, log_stream,
          created_at, expires_at, updated_at, started_at, finished_at, submitted_at
        ) VALUES (
          ${record.id}, ${record.name}, ${record.owner}, ${record.project}, ${record.actorId}, ${record.lane}, ${record.status},
          ${sql.json(record.manifestJson as any)}, ${sql.json(record.policyDecisionJson as any)}, ${sql.json(record.executionPlanJson as any)},
          ${record.providerExecutionId}, ${record.artifactBucket}, ${record.artifactPrefix}, ${record.logGroup}, ${record.logStream},
          ${record.createdAt}, ${record.expiresAt}, ${record.updatedAt},
          ${record.startedAt ?? null}, ${record.finishedAt ?? null}, ${record.submittedAt ?? null}
        )
        RETURNING *
      `;
      return rowToRecord(row);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new Error(`Workload already exists: ${record.id}`);
      }
      throw err;
    }
  }

  async get(id: string): Promise<WorkloadRecord | null> {
    const sql = getSql();
    const [row] = await sql<WorkloadRow[]>`SELECT * FROM workloads WHERE id = ${id}`;
    return row ? rowToRecord(row) : null;
  }

  async list(filter: WorkloadFilter = {}): Promise<WorkloadRecord[]> {
    const sql = getSql();
    const rows = await sql<WorkloadRow[]>`
      SELECT * FROM workloads
      WHERE (${filter.project ?? null}::text IS NULL OR project = ${filter.project ?? null})
        AND (${filter.actorId ?? null}::text IS NULL OR actor_id = ${filter.actorId ?? null})
        AND (${filter.status ?? null}::text IS NULL OR status = ${filter.status ?? null})
    `;
    return rows.map(rowToRecord);
  }

  async update(id: string, patch: Partial<WorkloadRecord>): Promise<WorkloadRecord> {
    const sql = getSql();
    const current = await this.get(id);
    if (!current) {
      throw new Error(`Workload not found: ${id}`);
    }
    const next: WorkloadRecord = { ...current, ...patch };
    const [row] = await sql<WorkloadRow[]>`
      UPDATE workloads SET
        name = ${next.name},
        owner = ${next.owner},
        project = ${next.project},
        actor_id = ${next.actorId},
        lane = ${next.lane},
        status = ${next.status},
        manifest_json = ${sql.json(next.manifestJson as any)},
        policy_decision_json = ${sql.json(next.policyDecisionJson as any)},
        execution_plan_json = ${sql.json(next.executionPlanJson as any)},
        provider_execution_id = ${next.providerExecutionId},
        artifact_bucket = ${next.artifactBucket},
        artifact_prefix = ${next.artifactPrefix},
        log_group = ${next.logGroup},
        log_stream = ${next.logStream},
        started_at = ${next.startedAt ?? null},
        finished_at = ${next.finishedAt ?? null},
        submitted_at = ${next.submittedAt ?? null},
        updated_at = now()
      WHERE id = ${id}
      RETURNING *
    `;
    return rowToRecord(row);
  }

  async findExpiredActive(now: Date = new Date()): Promise<WorkloadRecord[]> {
    const sql = getSql();
    const rows = await sql<WorkloadRow[]>`
      SELECT * FROM workloads
      WHERE status IN ('submitted', 'planned', 'running')
        AND expires_at <= ${now}
    `;
    return rows.map(rowToRecord);
  }
}
