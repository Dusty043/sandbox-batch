import http from "node:http";
import { fileURLToPath } from "node:url";
import { resolveStaticFile } from "./static-handler.js";
import { createProdService } from "./bootstrap.js";
import type { SandboxService } from "../sandbox-service.js";
import type { AuthProvider } from "../auth/api-key-auth.js";
import type { Actor, Project, WorkloadStatus } from "../types.js";

const DEV_ACTOR: Actor = {
  id: "user_dev_001",
  role: "developer",
  team: "ai-platform"
};

const DEV_PROJECT: Project = {
  id: "project-intake-os",
  ownerTeam: "ai-platform",
  sensitivity: "internal"
};

const DEFAULT_PUBLIC_DIR = fileURLToPath(new URL("../../public", import.meta.url));

export interface HandleRequestDeps {
  service?: SandboxService;
  authProvider?: AuthProvider | null;
  mockControlsEnabled?: boolean;
  publicDir?: string;
}

// The whole router, extracted so it can be driven by both the local-dev
// http.Server (below) and a serverless function (api/[...path].ts on the
// deploy-vercel-supabase branch) — same request/response shapes, same logic,
// one source of truth for routing, auth, and the 405 method map.
export async function handleRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  { service, authProvider = null, mockControlsEnabled = process.env.MOCK_CONTROLS_ENABLED !== "false", publicDir = DEFAULT_PUBLIC_DIR }: HandleRequestDeps
): Promise<void> {
    try {
      const url = new URL(req.url!, `http://${req.headers.host}`);

      if (req.method === "GET" && url.pathname === "/health") {
        return sendJson(res, 200, { ok: true, service: "sandbox-runtime-phase1" });
      }

      // The UI shell is served unauthenticated — it prompts for an API key client-side
      // and attaches it as a Bearer token on every API call from then on.
      if (req.method === "GET" && (url.pathname === "/" || url.pathname.startsWith("/ui/"))) {
        const file = await resolveStaticFile(publicDir, url.pathname);
        if (!file) return sendJson(res, 404, { error: "not_found" });
        res.writeHead(200, { "content-type": file.contentType, "content-length": file.body.length });
        res.end(file.body);
        return;
      }

      // Authenticate — when an authProvider is configured every non-health request requires a valid key
      let actor: Actor = DEV_ACTOR;
      if (authProvider) {
        const authResult = authProvider.authenticate(req);
        if (!authResult) return sendJson(res, 401, { error: "unauthorized", message: "Valid Bearer token required." });
        actor = authResult.actor;
      }

      if (req.method === "POST" && url.pathname === "/sandbox/workloads") {
        let body: Record<string, unknown>;
        try {
          body = await readJson(req) as Record<string, unknown>;
        } catch {
          return sendJson(res, 400, { error: "invalid_json", message: "Request body must be valid JSON." });
        }
        const result = await service!.submit({
          actor,
          project: (body.project as Project) ?? DEV_PROJECT,
          manifest: body.manifest
        });
        const status = result.result === "allow" ? 202 : result.result === "invalid" ? 400 : 200;
        return sendJson(res, status, result);
      }

      if (req.method === "GET" && url.pathname === "/sandbox/workloads") {
        const statusParam = url.searchParams.get("status") as WorkloadStatus | null;
        const actorIdParam = url.searchParams.get("actorId");
        const projectParam = url.searchParams.get("project");
        const records = await service!.listWorkloads({
          ...(statusParam ? { status: statusParam } : {}),
          ...(actorIdParam ? { actorId: actorIdParam } : {}),
          ...(projectParam ? { project: projectParam } : {})
        });
        return sendJson(res, 200, { records });
      }

      if (req.method === "POST" && url.pathname === "/admin/cleanup") {
        const cleaned = await service!.cleanupExpired();
        return sendJson(res, 200, { cleaned });
      }

      const workloadBase = url.pathname.match(/^\/sandbox\/workloads\/([^/]+)$/);
      if (req.method === "GET" && workloadBase) {
        const record = await service!.getWorkload(workloadBase[1]);
        if (!record) return sendJson(res, 404, { error: "not_found" });
        return sendJson(res, 200, { record });
      }

      const syncMatch = url.pathname.match(/^\/sandbox\/workloads\/([^/]+)\/sync$/);
      if (req.method === "POST" && syncMatch) {
        const record = await service!.syncWorkload(syncMatch[1]);
        if (!record) return sendJson(res, 404, { error: "not_found" });
        return sendJson(res, 200, { record });
      }

      const auditMatch = url.pathname.match(/^\/sandbox\/workloads\/([^/]+)\/audit$/);
      if (req.method === "GET" && auditMatch) {
        const events = await service!.getAudit(auditMatch[1]);
        return sendJson(res, 200, { events });
      }

      const reportMatch = url.pathname.match(/^\/sandbox\/workloads\/([^/]+)\/report$/);
      if (req.method === "GET" && reportMatch) {
        const report = await service!.getSubmissionReport(reportMatch[1]);
        if (!report) return sendJson(res, 404, { error: "not_found" });
        return sendJson(res, 200, { report });
      }

      const cancelMatch = url.pathname.match(/^\/sandbox\/workloads\/([^/]+)\/cancel$/);
      if (req.method === "POST" && cancelMatch) {
        const result = await service!.cancel({
          actor,
          workloadId: cancelMatch[1]
        });
        return sendJson(res, result.result === "not_found" ? 404 : 200, result);
      }

      const approveMatch = url.pathname.match(/^\/sandbox\/workloads\/([^/]+)\/approve$/);
      if (req.method === "POST" && approveMatch) {
        const result = await service!.approve({
          actor,
          workloadId: approveMatch[1]
        });
        return sendJson(res, approveResultStatus(result.result), result);
      }

      const logsMatch = url.pathname.match(/^\/sandbox\/workloads\/([^/]+)\/logs$/);
      if (req.method === "GET" && logsMatch) {
        const logs = await service!.getLogs(logsMatch[1]);
        return sendJson(res, 200, { logs });
      }

      const mockSucceedMatch = url.pathname.match(/^\/sandbox\/workloads\/([^/]+)\/mock\/succeed$/);
      if (req.method === "POST" && mockSucceedMatch) {
        if (!mockControlsEnabled) return sendJson(res, 404, { error: "not_found" });
        const result = await service!.forceMockComplete({ workloadId: mockSucceedMatch[1], outcome: "succeeded" });
        return sendJson(res, mockResultStatus(result.result), result);
      }

      const mockFailMatch = url.pathname.match(/^\/sandbox\/workloads\/([^/]+)\/mock\/fail$/);
      if (req.method === "POST" && mockFailMatch) {
        if (!mockControlsEnabled) return sendJson(res, 404, { error: "not_found" });
        const body = await readJson(req).catch(() => ({}) as Record<string, unknown>) as Record<string, unknown>;
        const result = await service!.forceMockComplete({
          workloadId: mockFailMatch[1],
          outcome: "failed",
          reason: body.reason as string | undefined
        });
        return sendJson(res, mockResultStatus(result.result), result);
      }

      // RFC 9110 §15.5.6 — return 405 with Allow header for known paths with wrong method
      const METHOD_MAP: Array<[RegExp | string, string[]]> = [
        ["/health", ["GET"]],
        ["/", ["GET"]],
        [/^\/ui\/.*$/, ["GET"]],
        ["/sandbox/workloads", ["GET", "POST"]],
        ["/admin/cleanup", ["POST"]],
        [/^\/sandbox\/workloads\/[^/]+$/, ["GET"]],
        [/^\/sandbox\/workloads\/[^/]+\/sync$/, ["POST"]],
        [/^\/sandbox\/workloads\/[^/]+\/audit$/, ["GET"]],
        [/^\/sandbox\/workloads\/[^/]+\/report$/, ["GET"]],
        [/^\/sandbox\/workloads\/[^/]+\/cancel$/, ["POST"]],
        [/^\/sandbox\/workloads\/[^/]+\/approve$/, ["POST"]],
        [/^\/sandbox\/workloads\/[^/]+\/logs$/, ["GET"]],
        [/^\/sandbox\/workloads\/[^/]+\/mock\/succeed$/, ["POST"]],
        [/^\/sandbox\/workloads\/[^/]+\/mock\/fail$/, ["POST"]],
      ];
      for (const [pattern, allowed] of METHOD_MAP) {
        const pathMatches = typeof pattern === "string"
          ? url.pathname === pattern
          : (pattern as RegExp).test(url.pathname);
        if (pathMatches && !allowed.includes(req.method!)) {
          res.setHeader("Allow", allowed.join(", "));
          return sendJson(res, 405, { error: "method_not_allowed", allow: allowed });
        }
      }

      return sendJson(res, 404, { error: "not_found" });
    } catch (err) {
      console.error("Unhandled error:", err);
      return sendJson(res, 500, { error: "Internal server error" });
    }
}

// Local-dev / EC2-track server. The setInterval loops here are how status
// stays fresh without a serverless getSubmissionReport-triggered sync — only
// meaningful where a persistent process actually exists.
export function createServer({
  service,
  authProvider = null,
  mockControlsEnabled = process.env.MOCK_CONTROLS_ENABLED !== "false",
  startPollingLoop = false,
  startCleanupLoop = false,
  pollIntervalMs = 2_000,
  cleanupIntervalMs = 60_000,
  publicDir = DEFAULT_PUBLIC_DIR
}: HandleRequestDeps & {
  startPollingLoop?: boolean;
  startCleanupLoop?: boolean;
  pollIntervalMs?: number;
  cleanupIntervalMs?: number;
} = {}) {
  const deps: HandleRequestDeps = { service, authProvider, mockControlsEnabled, publicDir };
  const server = http.createServer((req, res) => handleRequest(req, res, deps));

  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let cleanupTimer: ReturnType<typeof setInterval> | null = null;

  function start(port: number = Number(process.env.PORT ?? 8787)): Promise<http.Server> {
    if (startPollingLoop) {
      pollTimer = setInterval(() => {
        service!.syncActive().catch((err) => console.error("syncActive error:", err));
      }, pollIntervalMs);
      pollTimer.unref();
    }
    if (startCleanupLoop) {
      cleanupTimer = setInterval(() => {
        service!.cleanupExpired().catch((err) => console.error("cleanupExpired error:", err));
      }, cleanupIntervalMs);
      cleanupTimer.unref();
    }
    return new Promise((resolve) => {
      server.listen(port, () => {
        console.log(`sandbox phase1 server listening on http://localhost:${port}`);
        resolve(server);
      });
    });
  }

  function stop(): Promise<void> {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (cleanupTimer) { clearInterval(cleanupTimer); cleanupTimer = null; }
    return new Promise((resolve) => server.close(() => resolve()));
  }

  return { server, start, stop };
}

function mockResultStatus(result: string): number {
  switch (result) {
    case "ok": return 200;
    case "not_found": return 404;
    case "not_running": return 409;
    case "unsupported": return 400;
    case "invalid_outcome": return 400;
    default: return 500;
  }
}

function approveResultStatus(result: string): number {
  switch (result) {
    case "allow": return 200;
    case "not_found": return 404;
    case "deny": return 403;
    case "invalid_state": return 409;
    default: return 500;
  }
}

function readJson(req: http.IncomingMessage, maxBytes = 1_048_576): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalSize = 0;
    req.on("data", (chunk: Buffer) => {
      totalSize += chunk.length;
      if (totalSize > maxBytes) {
        req.destroy();
        return reject(new Error("Request body too large"));
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: http.ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body)
  });
  res.end(body);
}

// Bootstrap — only runs when executed directly (not when imported by tests)
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.env.DATABASE_URL) {
    console.log("sandbox: using Postgres-backed storage");
  } else {
    console.warn("sandbox: WARNING — DATABASE_URL not set, using in-memory storage (state lost on restart)");
  }

  const { service: svc, authProvider, config } = createProdService(process.env);

  if (authProvider) {
    console.log("sandbox: API key auth enabled");
  } else {
    console.warn("sandbox: WARNING — SANDBOX_API_KEYS not set, running in unauthenticated dev mode");
  }

  const { start } = createServer({
    service: svc,
    authProvider,
    mockControlsEnabled: config.adapterType === "mock",
    startPollingLoop: true,
    startCleanupLoop: true
  });

  start();
}
