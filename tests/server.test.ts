import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { SandboxService } from "../src/sandbox-service.js";
import { InMemoryWorkloadStore } from "../src/store/in-memory-store.js";
import { InMemoryAuditStore } from "../src/audit/audit-store.js";
import { MockSandboxAdapter } from "../src/adapters/mock-adapter.js";
import { defaultPolicyProfile } from "../src/policy/default-profile.js";
import { createServer } from "../src/api/server.js";

async function loadManifest(name: string): Promise<unknown> {
  return JSON.parse(
    await readFile(new URL(`../examples/workloads/${name}`, import.meta.url), "utf8")
  ) as unknown;
}

function makeService(): SandboxService {
  return new SandboxService({
    workloadStore: new InMemoryWorkloadStore(),
    auditStore: new InMemoryAuditStore(),
    adapter: new MockSandboxAdapter(),
    policyProfile: defaultPolicyProfile,
    clock: () => new Date("2026-06-17T00:00:00.000Z")
  });
}

async function setupServer(serverOpts: { mockControlsEnabled?: boolean; publicDir?: string } = {}) {
  const service = makeService();
  const { start, stop } = createServer({
    service,
    startPollingLoop: false,
    startCleanupLoop: false,
    ...serverOpts
  });
  const server = await start(0);
  const { port } = server.address() as AddressInfo;
  const base = `http://localhost:${port}`;

  async function req(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
    return new Promise((resolve, reject) => {
      const payload = body ? JSON.stringify(body) : null;
      const options: http.RequestOptions = {
        method,
        headers: {
          "content-type": "application/json",
          ...(payload ? { "content-length": String(Buffer.byteLength(payload)) } : {})
        }
      };
      const r = http.request(`${base}${path}`, options, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          resolve({ status: res.statusCode!, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
        });
      });
      r.on("error", reject);
      if (payload) r.write(payload);
      r.end();
    });
  }

  return { service, req, stop };
}

// --- health ---

test("GET /health returns ok", async () => {
  const { req, stop } = await setupServer();
  try {
    const { status, body } = await req("GET", "/health");
    assert.equal(status, 200);
    assert.equal(body.ok, true);
  } finally {
    await stop();
  }
});

// --- static UI ---

test("GET / serves the UI shell unauthenticated even with an authProvider configured", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "sandbox-public-test-"));
  await writeFile(path.join(dir, "index.html"), "<h1>sandbox ui</h1>");
  try {
    const service = makeService();
    const { start, stop } = createServer({
      service,
      publicDir: dir,
      authProvider: { authenticate: () => null }
    });
    const server = await start(0);
    const { port } = server.address() as AddressInfo;
    try {
      const res = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        http.get(`http://localhost:${port}/`, (r) => {
          const chunks: Buffer[] = [];
          r.on("data", (c: Buffer) => chunks.push(c));
          r.on("end", () => resolve({ status: r.statusCode!, body: Buffer.concat(chunks).toString("utf8") }));
        }).on("error", reject);
      });
      assert.equal(res.status, 200);
      assert.equal(res.body, "<h1>sandbox ui</h1>");
    } finally {
      await stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("GET /ui/missing.js returns 404 when the file doesn't exist", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "sandbox-public-test-"));
  try {
    const { req, stop } = await setupServer({ publicDir: dir });
    try {
      const { status } = await req("GET", "/ui/missing.js");
      assert.equal(status, 404);
    } finally {
      await stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("API routes still require auth when an authProvider is configured", async () => {
  const service = makeService();
  const { start, stop } = createServer({
    service,
    authProvider: { authenticate: () => null }
  });
  const server = await start(0);
  const { port } = server.address() as AddressInfo;
  try {
    const res = await new Promise<{ status: number }>((resolve, reject) => {
      http.get(`http://localhost:${port}/sandbox/workloads`, (r) => resolve({ status: r.statusCode! })).on("error", reject);
    });
    assert.equal(res.status, 401);
  } finally {
    await stop();
  }
});

// --- submit ---

test("POST /sandbox/workloads returns 202 for allowed workload", async () => {
  const { req, stop } = await setupServer();
  try {
    const manifest = await loadManifest("small-job.json");
    const { status, body } = await req("POST", "/sandbox/workloads", { manifest });
    assert.equal(status, 202);
    assert.equal(body.result, "allow");
    assert.ok(body.workloadId);
  } finally {
    await stop();
  }
});

test("POST /sandbox/workloads returns 400 for invalid manifest", async () => {
  const { req, stop } = await setupServer();
  try {
    const { status, body } = await req("POST", "/sandbox/workloads", { manifest: { bad: true } });
    assert.equal(status, 400);
    assert.equal(body.result, "invalid");
  } finally {
    await stop();
  }
});

test("POST /sandbox/workloads returns 200 for policy denial", async () => {
  const { req, stop } = await setupServer();
  try {
    const manifest = await loadManifest("denied-public-network.json");
    const { status, body } = await req("POST", "/sandbox/workloads", { manifest });
    assert.equal(status, 200);
    assert.equal(body.result, "deny");
  } finally {
    await stop();
  }
});

// --- list ---

test("GET /sandbox/workloads returns submitted records", async () => {
  const { req, stop } = await setupServer();
  try {
    const manifest = await loadManifest("small-job.json");
    await req("POST", "/sandbox/workloads", { manifest });

    const { status, body } = await req("GET", "/sandbox/workloads");
    assert.equal(status, 200);
    assert.equal(body.records.length, 1);
  } finally {
    await stop();
  }
});

// --- get ---

test("GET /sandbox/workloads/{id} returns the record", async () => {
  const { req, stop } = await setupServer();
  try {
    const manifest = await loadManifest("small-job.json");
    const { body: sub } = await req("POST", "/sandbox/workloads", { manifest });

    const { status, body } = await req("GET", `/sandbox/workloads/${sub.workloadId}`);
    assert.equal(status, 200);
    assert.equal(body.record.id, sub.workloadId);
  } finally {
    await stop();
  }
});

test("GET /sandbox/workloads/{id} returns 404 for unknown id", async () => {
  const { req, stop } = await setupServer();
  try {
    const { status } = await req("GET", "/sandbox/workloads/sw_ghost");
    assert.equal(status, 404);
  } finally {
    await stop();
  }
});

// --- sync ---

test("POST /sandbox/workloads/{id}/sync advances submitted to running", async () => {
  const { req, stop } = await setupServer();
  try {
    const manifest = await loadManifest("small-job.json");
    const { body: sub } = await req("POST", "/sandbox/workloads", { manifest });

    const { status, body } = await req("POST", `/sandbox/workloads/${sub.workloadId}/sync`);
    assert.equal(status, 200);
    assert.equal(body.record.status, "running");
  } finally {
    await stop();
  }
});

test("POST /sandbox/workloads/{id}/sync returns 404 for unknown id", async () => {
  const { req, stop } = await setupServer();
  try {
    const { status } = await req("POST", "/sandbox/workloads/sw_ghost/sync");
    assert.equal(status, 404);
  } finally {
    await stop();
  }
});

// --- audit ---

test("GET /sandbox/workloads/{id}/audit returns events", async () => {
  const { req, stop } = await setupServer();
  try {
    const manifest = await loadManifest("small-job.json");
    const { body: sub } = await req("POST", "/sandbox/workloads", { manifest });

    const { status, body } = await req("GET", `/sandbox/workloads/${sub.workloadId}/audit`);
    assert.equal(status, 200);
    assert.ok(body.events.length >= 3);
    assert.equal(body.events[0].type, "SANDBOX_WORKLOAD_SUBMITTED");
  } finally {
    await stop();
  }
});

test("GET /sandbox/workloads/{id}/audit returns empty array for unknown id", async () => {
  const { req, stop } = await setupServer();
  try {
    const { status, body } = await req("GET", "/sandbox/workloads/sw_ghost/audit");
    assert.equal(status, 200);
    assert.deepEqual(body.events, []);
  } finally {
    await stop();
  }
});

// --- submission report ---

test("GET /sandbox/workloads/{id}/report returns a consolidated record", async () => {
  const { req, stop } = await setupServer();
  try {
    const manifest = await loadManifest("small-job.json");
    const { body: sub } = await req("POST", "/sandbox/workloads", { manifest });

    const { status, body } = await req("GET", `/sandbox/workloads/${sub.workloadId}/report`);
    assert.equal(status, 200);
    assert.equal(body.report.workloadId, sub.workloadId);
    assert.ok(body.report.submittedBy);
    assert.equal(body.report.policyDecision.result, "allow");
    assert.ok(body.report.timeline.length >= 3);
    assert.ok(Array.isArray(body.report.logs));
  } finally {
    await stop();
  }
});

test("GET /sandbox/workloads/{id}/report returns 404 for unknown id", async () => {
  const { req, stop } = await setupServer();
  try {
    const { status, body } = await req("GET", "/sandbox/workloads/sw_ghost/report");
    assert.equal(status, 404);
    assert.equal(body.error, "not_found");
  } finally {
    await stop();
  }
});

test("PUT /sandbox/workloads/{id}/report returns 405 with Allow: GET", async () => {
  const { req, stop } = await setupServer();
  try {
    const { status, body } = await req("PUT", "/sandbox/workloads/sw_ghost/report");
    assert.equal(status, 405);
    assert.deepEqual(body.allow, ["GET"]);
  } finally {
    await stop();
  }
});

// --- actor/project filtering ---

test("GET /sandbox/workloads?actorId=... filters by submitter", async () => {
  const { req, stop } = await setupServer();
  try {
    const manifest = await loadManifest("small-job.json");
    await req("POST", "/sandbox/workloads", { manifest });

    const { status, body } = await req("GET", "/sandbox/workloads?actorId=user_dev_001");
    assert.equal(status, 200);
    assert.ok(body.records.length >= 1);
    assert.ok(body.records.every((r: any) => r.actorId === "user_dev_001"));

    const { body: none } = await req("GET", "/sandbox/workloads?actorId=someone_else");
    assert.deepEqual(none.records, []);
  } finally {
    await stop();
  }
});

// --- mock controls ---

test("POST /mock/succeed transitions workload to succeeded", async () => {
  const { req, stop } = await setupServer({ mockControlsEnabled: true });
  try {
    const manifest = await loadManifest("small-job.json");
    const { body: sub } = await req("POST", "/sandbox/workloads", { manifest });

    const { status, body } = await req("POST", `/sandbox/workloads/${sub.workloadId}/mock/succeed`);
    assert.equal(status, 200);
    assert.equal(body.result, "ok");
    assert.equal(body.record.status, "succeeded");
  } finally {
    await stop();
  }
});

test("POST /mock/fail transitions workload to failed", async () => {
  const { req, stop } = await setupServer({ mockControlsEnabled: true });
  try {
    const manifest = await loadManifest("small-job.json");
    const { body: sub } = await req("POST", "/sandbox/workloads", { manifest });

    const { status, body } = await req("POST", `/sandbox/workloads/${sub.workloadId}/mock/fail`, { reason: "oom" });
    assert.equal(status, 200);
    assert.equal(body.record.status, "failed");
  } finally {
    await stop();
  }
});

test("POST /mock/succeed returns 404 when mock controls disabled", async () => {
  const { req, stop } = await setupServer({ mockControlsEnabled: false });
  try {
    const manifest = await loadManifest("small-job.json");
    const { body: sub } = await req("POST", "/sandbox/workloads", { manifest });

    const { status } = await req("POST", `/sandbox/workloads/${sub.workloadId}/mock/succeed`);
    assert.equal(status, 404);
  } finally {
    await stop();
  }
});

test("POST /mock/succeed returns 404 for unknown workload", async () => {
  const { req, stop } = await setupServer({ mockControlsEnabled: true });
  try {
    const { status } = await req("POST", "/sandbox/workloads/sw_ghost/mock/succeed");
    assert.equal(status, 404);
  } finally {
    await stop();
  }
});

test("POST /mock/succeed returns 409 when workload has no provider execution", async () => {
  const { req, stop } = await setupServer({ mockControlsEnabled: true });
  try {
    const manifest = await loadManifest("private-network-approval.json");
    const { body: sub } = await req("POST", "/sandbox/workloads", { manifest });

    const { status } = await req("POST", `/sandbox/workloads/${sub.workloadId}/mock/succeed`);
    assert.equal(status, 409);
  } finally {
    await stop();
  }
});

// --- admin/cleanup ---

test("POST /admin/cleanup returns cleaned records", async () => {
  const { req, stop } = await setupServer();
  try {
    const { status, body } = await req("POST", "/admin/cleanup");
    assert.equal(status, 200);
    assert.ok(Array.isArray(body.cleaned));
  } finally {
    await stop();
  }
});

// --- cancel ---

test("POST /sandbox/workloads/:id/cancel transitions to cancelled", async () => {
  const { req, stop } = await setupServer();
  try {
    const manifest = await loadManifest("small-job.json");
    const { body: sub } = await req("POST", "/sandbox/workloads", { manifest });

    const { status, body } = await req("POST", `/sandbox/workloads/${sub.workloadId}/cancel`);
    assert.equal(status, 200);
    assert.equal(body.result, "cancelled");
    assert.equal(body.record.status, "cancelled");
  } finally {
    await stop();
  }
});

test("POST /sandbox/workloads/:id/cancel returns 404 for unknown workload", async () => {
  const { req, stop } = await setupServer();
  try {
    const { status, body } = await req("POST", "/sandbox/workloads/sw_ghost/cancel");
    assert.equal(status, 404);
    assert.equal(body.result, "not_found");
  } finally {
    await stop();
  }
});

// --- approve ---

test("POST /sandbox/workloads/:id/approve dispatches a pending_approval workload for an approver", async () => {
  const service = makeService();
  const approver = { id: "user_admin_001", role: "platform_admin", team: "ai-platform" };
  const { start, stop } = createServer({
    service,
    authProvider: { authenticate: () => ({ actor: approver }) }
  });
  const server = await start(0);
  const { port } = server.address() as AddressInfo;
  const base = `http://localhost:${port}`;

  async function req(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
    return new Promise((resolve, reject) => {
      const payload = body ? JSON.stringify(body) : null;
      const r = http.request(`${base}${path}`, { method, headers: { "content-type": "application/json", authorization: "Bearer x" } }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode!, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
      });
      r.on("error", reject);
      if (payload) r.write(payload);
      r.end();
    });
  }

  try {
    const manifest = await loadManifest("private-network-approval.json");
    const { body: sub } = await req("POST", "/sandbox/workloads", { manifest });
    assert.equal(sub.result, "requires_approval");

    const { status, body } = await req("POST", `/sandbox/workloads/${sub.workloadId}/approve`);
    assert.equal(status, 200);
    assert.equal(body.result, "allow");
    assert.equal(body.record.status, "submitted");
  } finally {
    await stop();
  }
});

test("POST /sandbox/workloads/:id/approve returns 403 for an actor without approver role", async () => {
  const { req, stop } = await setupServer();
  try {
    const manifest = await loadManifest("private-network-approval.json");
    const { body: sub } = await req("POST", "/sandbox/workloads", { manifest });
    assert.equal(sub.result, "requires_approval");

    const { status, body } = await req("POST", `/sandbox/workloads/${sub.workloadId}/approve`);
    assert.equal(status, 403);
    assert.equal(body.result, "deny");
  } finally {
    await stop();
  }
});

test("POST /sandbox/workloads/:id/approve returns 404 for unknown workload", async () => {
  const { req, stop } = await setupServer();
  try {
    const { status, body } = await req("POST", "/sandbox/workloads/sw_ghost/approve");
    assert.equal(status, 404);
    assert.equal(body.result, "not_found");
  } finally {
    await stop();
  }
});

test("PUT /sandbox/workloads/{id}/approve returns 405 with Allow: POST", async () => {
  const { req, stop } = await setupServer();
  try {
    const { status, body } = await req("PUT", "/sandbox/workloads/sw_ghost/approve");
    assert.equal(status, 405);
    assert.deepEqual(body.allow, ["POST"]);
  } finally {
    await stop();
  }
});

// --- logs ---

test("GET /sandbox/workloads/:id/logs returns array", async () => {
  const { req, stop } = await setupServer();
  try {
    const manifest = await loadManifest("small-job.json");
    const { body: sub } = await req("POST", "/sandbox/workloads", { manifest });

    const { status, body } = await req("GET", `/sandbox/workloads/${sub.workloadId}/logs`);
    assert.equal(status, 200);
    assert.ok(Array.isArray(body.logs));
  } finally {
    await stop();
  }
});

// Regression: ISSUE-001 — malformed JSON body returned 500 instead of 400
test("POST /sandbox/workloads returns 400 for malformed JSON body", async () => {
  const service = makeService();
  const { start, stop } = createServer({ service, startPollingLoop: false, startCleanupLoop: false });
  const srv = await start(0);
  const base = `http://localhost:${(srv.address() as AddressInfo).port}`;
  try {
    const malformed = "not-valid-json";
    const { status, body } = await new Promise<{ status: number; body: any }>((resolve, reject) => {
      const r = http.request(`${base}/sandbox/workloads`, {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(malformed)) }
      }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode!, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
      });
      r.on("error", reject);
      r.write(malformed);
      r.end();
    });
    assert.equal(status, 400);
    assert.equal(body.error, "invalid_json");
  } finally {
    await stop();
  }
});

// --- full HTTP lifecycle flow ---

test("full HTTP flow: submit -> sync -> mock/succeed with audit", async () => {
  const { req, stop } = await setupServer({ mockControlsEnabled: true });
  try {
    const manifest = await loadManifest("small-job.json");

    const { body: sub } = await req("POST", "/sandbox/workloads", { manifest });
    assert.equal(sub.result, "allow");
    assert.equal(sub.status, "submitted");

    const { body: synced } = await req("POST", `/sandbox/workloads/${sub.workloadId}/sync`);
    assert.equal(synced.record.status, "running");

    const { body: completed } = await req("POST", `/sandbox/workloads/${sub.workloadId}/mock/succeed`);
    assert.equal(completed.record.status, "succeeded");

    const { body: audit } = await req("GET", `/sandbox/workloads/${sub.workloadId}/audit`);
    const types = audit.events.map((e: any) => e.type);
    assert.ok(types.includes("SANDBOX_WORKLOAD_SUBMITTED"));
    assert.ok(types.includes("SANDBOX_EXECUTION_PLANNED"));
    assert.ok(types.includes("SANDBOX_WORKLOAD_PROVIDER_SUBMITTED"));
    assert.ok(types.includes("SANDBOX_WORKLOAD_STATUS_SYNCED"));
  } finally {
    await stop();
  }
});

// ---------------------------------------------------------------------------
// ISSUE-003/004 — mixed-state list behavior and ?status= filter
// ---------------------------------------------------------------------------

test("GET /sandbox/workloads returns all records including policy_denied by default", async () => {
  const { req, stop } = await setupServer();
  try {
    // One valid submission (submitted) and one invalid (policy_denied)
    await req("POST", "/sandbox/workloads", { manifest: await loadManifest("small-job.json") });
    await req("POST", "/sandbox/workloads", { manifest: { bad: true } });

    const { status, body } = await req("GET", "/sandbox/workloads");
    assert.equal(status, 200);
    assert.equal(body.records.length, 2);
    const statuses = body.records.map((r: any) => r.status).sort();
    assert.deepEqual(statuses, ["policy_denied", "submitted"]);
  } finally {
    await stop();
  }
});

test("GET /sandbox/workloads?status=submitted excludes policy_denied records", async () => {
  const { req, stop } = await setupServer();
  try {
    await req("POST", "/sandbox/workloads", { manifest: await loadManifest("small-job.json") });
    await req("POST", "/sandbox/workloads", { manifest: { bad: true } });

    const { status, body } = await req("GET", "/sandbox/workloads?status=submitted");
    assert.equal(status, 200);
    assert.equal(body.records.length, 1);
    assert.equal(body.records[0].status, "submitted");
  } finally {
    await stop();
  }
});

test("GET /sandbox/workloads?status=policy_denied returns only denied records", async () => {
  const { req, stop } = await setupServer();
  try {
    await req("POST", "/sandbox/workloads", { manifest: await loadManifest("small-job.json") });
    await req("POST", "/sandbox/workloads", { manifest: { bad: true } });

    const { status, body } = await req("GET", "/sandbox/workloads?status=policy_denied");
    assert.equal(status, 200);
    assert.equal(body.records.length, 1);
    assert.equal(body.records[0].status, "policy_denied");
  } finally {
    await stop();
  }
});

// ---------------------------------------------------------------------------
// ISSUE-005 — wrong HTTP methods must return 405 with Allow header
// ---------------------------------------------------------------------------

test("DELETE /sandbox/workloads returns 405 with Allow: GET, POST", async () => {
  const { req, stop } = await setupServer();
  try {
    const { status, body } = await req("DELETE", "/sandbox/workloads");
    assert.equal(status, 405);
    assert.ok(Array.isArray(body.allow), "allow field must be an array");
    assert.ok(body.allow.includes("GET"), "GET must be in allow list");
    assert.ok(body.allow.includes("POST"), "POST must be in allow list");
  } finally {
    await stop();
  }
});

test("PUT /health returns 405 with Allow: GET", async () => {
  const { req, stop } = await setupServer();
  try {
    const { status, body } = await req("PUT", "/health");
    assert.equal(status, 405);
    assert.deepEqual(body.allow, ["GET"]);
  } finally {
    await stop();
  }
});
