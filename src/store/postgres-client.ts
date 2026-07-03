import postgres from "postgres";

// Module-scoped singleton so warm Vercel invocations reuse one connection
// instead of opening a new one per request. Use Supabase's pooler connection
// string (port 6543, transaction mode) as DATABASE_URL in production —
// serverless cold starts otherwise exhaust Supabase's direct connection cap.
let sql: postgres.Sql | null = null;

export function getSql(): postgres.Sql {
  if (!sql) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is not set — cannot create a Postgres connection.");
    }
    sql = postgres(connectionString, { max: 1 });
  }
  return sql;
}

export async function closeSql(): Promise<void> {
  if (sql) {
    await sql.end();
    sql = null;
  }
}
