import type { AuditStore, WorkloadStore } from "../types.js";
import { InMemoryWorkloadStore } from "./in-memory-store.js";
import { InMemoryAuditStore } from "../audit/audit-store.js";
import { PostgresWorkloadStore } from "./postgres-workload-store.js";
import { PostgresAuditStore } from "./postgres-audit-store.js";

// Shared by the local-dev bootstrap (src/api/server.ts) and the Vercel
// catch-all function (api/[...path].ts) so both pick storage the same way:
// DATABASE_URL present -> Postgres, absent -> in-memory (fine for local
// iteration and for tests, which construct their own in-memory stores
// directly and never call this).
export function createStores(env: NodeJS.ProcessEnv = process.env): { workloadStore: WorkloadStore; auditStore: AuditStore } {
  if (env.DATABASE_URL) {
    return { workloadStore: new PostgresWorkloadStore(), auditStore: new PostgresAuditStore() };
  }
  return { workloadStore: new InMemoryWorkloadStore(), auditStore: new InMemoryAuditStore() };
}
