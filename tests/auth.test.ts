import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { SandboxService } from "../src/sandbox-service.js";
import { InMemoryWorkloadStore } from "../src/store/in-memory-store.js";
import { InMemoryAuditStore } from "../src/audit/audit-store.js";
import { MockSandboxAdapter } from "../src/adapters/mock-adapter.js";
import { defaultPolicyProfile } from "../src/policy/default-profile.js";
import { createServer } from "../src/api/server.js";
import { ApiKeyAuthProvider } from "../src/auth/api-key-auth.js";
import type { Actor, Project } from "../src/types.js";

const TEST_KEY = "sbx_testkey_abc123";
const TEST_ACTOR: Actor = { id: "user_authed", role: "developer", team: "ai-platform" };
const TEST_PROJECT: Project = { id: "project-intake-os", ownerTeam: "ai-platform", sensitivity: "internal" };

function makeService() {
  return new SandboxService({
    workloadStore: new InMemoryWorkloadStore(),
    auditStore: new InMemoryAuditStore(),
    adapter: new MockSandboxAdapter(),
    policyProfile: defaultPolicyProfile,
    clock: () => new Date("2026-06-17T00:00:00.000Z")
  });
}

async function loadManifest(name: string): Promise<unknown> {
  return JSON.parse(
    await readFile(new URL(`../examples/workloads/${name}`, import.meta.url), "utf8")
  ) as unknown;
}

type ReqOptions = {
  authorization?: string;
  body?: unknown;
};

async function startAuthServer(keys: Record<string, Actor> = { [TEST_KEY]: TEST_ACTOR }) {
  const authProvider = new ApiKeyAuthProvider(keys);
  const service = makeService();
  const { start, stop } = createServer({ service, authProvider, startPollingLoop: false, startCleanupLoop: false });
  const server = await start(0);
  const { port } = server.address() as AddressInfo;
  const base = `http://localhost:${port}`;

  async function req(method: string, path: string, opts: ReqOptions = {}): Promise<{ status: number; body: any }> {
    return new Promise((resolve, reject) => {
      const payload = opts.body ? JSON.stringify(opts.body) : null;
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (opts.authorization !== undefined) headers["authorization"] = opts.authorization;
      if (payload) headers["content-length"] = String(Buffer.byteLength(payload));
      const r = http.request(`${base}${path}`, { method, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode!, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
      });
      r.on("error", reject);
      if (payload) r.write(payload);
      r.end();
    });
  }

  return { req, stop };
}

// ---------------------------------------------------------------------------
// /health is unauthenticated
// ---------------------------------------------------------------------------

test("GET /health does not require auth", async () => {
  const { req, stop } = await startAuthServer();
  try {
    const { status, body } = await req("GET", "/health");
    assert.equal(status, 200);
    assert.equal(body.ok, true);
  } finally {
    await stop();
  }
});

// ---------------------------------------------------------------------------
// Missing / invalid / malformed keys → 401
// ---------------------------------------------------------------------------

test("POST /sandbox/workloads with no Authorization header returns 401", async () => {
  const { req, stop } = await startAuthServer();
  try {
    const manifest = await loadManifest("small-job.json");
    const { status, body } = await req("POST", "/sandbox/workloads", { body: { manifest, project: TEST_PROJECT } });
    assert.equal(status, 401);
    assert.equal(body.error, "unauthorized");
  } finally {
    await stop();
  }
});

test("POST /sandbox/workloads with invalid key returns 401", async () => {
  const { req, stop } = await startAuthServer();
  try {
    const manifest = await loadManifest("small-job.json");
    const { status, body } = await req("POST", "/sandbox/workloads", {
      authorization: "Bearer sbx_wrong_key",
      body: { manifest, project: TEST_PROJECT }
    });
    assert.equal(status, 401);
    assert.equal(body.error, "unauthorized");
  } finally {
    await stop();
  }
});

test("Authorization header without Bearer prefix returns 401", async () => {
  const { req, stop } = await startAuthServer();
  try {
    const manifest = await loadManifest("small-job.json");
    const { status } = await req("POST", "/sandbox/workloads", {
      authorization: TEST_KEY,
      body: { manifest, project: TEST_PROJECT }
    });
    assert.equal(status, 401);
  } finally {
    await stop();
  }
});

test("GET /sandbox/workloads with no key returns 401", async () => {
  const { req, stop } = await startAuthServer();
  try {
    const { status } = await req("GET", "/sandbox/workloads");
    assert.equal(status, 401);
  } finally {
    await stop();
  }
});

test("GET /sandbox/workloads/:id with no key returns 401", async () => {
  const { req, stop } = await startAuthServer();
  try {
    const { status } = await req("GET", "/sandbox/workloads/sw_any");
    assert.equal(status, 401);
  } finally {
    await stop();
  }
});

// ---------------------------------------------------------------------------
// Valid key → request proceeds
// ---------------------------------------------------------------------------

test("POST /sandbox/workloads with valid key returns 202 for allowed workload", async () => {
  const { req, stop } = await startAuthServer();
  try {
    const manifest = await loadManifest("small-job.json");
    const { status, body } = await req("POST", "/sandbox/workloads", {
      authorization: `Bearer ${TEST_KEY}`,
      body: { manifest, project: TEST_PROJECT }
    });
    assert.equal(status, 202);
    assert.equal(body.result, "allow");
  } finally {
    await stop();
  }
});

test("GET /sandbox/workloads with valid key returns 200", async () => {
  const { req, stop } = await startAuthServer();
  try {
    const { status } = await req("GET", "/sandbox/workloads", { authorization: `Bearer ${TEST_KEY}` });
    assert.equal(status, 200);
  } finally {
    await stop();
  }
});

// ---------------------------------------------------------------------------
// Actor comes from key, not body
// ---------------------------------------------------------------------------

test("Actor identity comes from API key, not request body", async () => {
  const { req, stop } = await startAuthServer();
  try {
    const manifest = await loadManifest("small-job.json");
    const { status, body } = await req("POST", "/sandbox/workloads", {
      authorization: `Bearer ${TEST_KEY}`,
      body: {
        manifest,
        project: TEST_PROJECT,
        actor: { id: "EVIL_OVERRIDE", role: "admin", team: "hackers" }
      }
    });
    assert.equal(status, 202);
    assert.equal(body.result, "allow");
    assert.equal(body.record.actorId, TEST_ACTOR.id);
  } finally {
    await stop();
  }
});

test("Policy deny still fires with auth — outsider team is denied", async () => {
  const outsiderActor: Actor = { id: "user_other", role: "developer", team: "other-team" };
  const { req, stop } = await startAuthServer({ sbx_outsider: outsiderActor });
  try {
    const manifest = await loadManifest("small-job.json");
    const { status, body } = await req("POST", "/sandbox/workloads", {
      authorization: "Bearer sbx_outsider",
      body: { manifest, project: TEST_PROJECT }
    });
    assert.equal(status, 200);
    assert.equal(body.result, "deny");
  } finally {
    await stop();
  }
});

// ---------------------------------------------------------------------------
// Dev-mode fallback: no authProvider → DEV_ACTOR used, no 401
// ---------------------------------------------------------------------------

test("server without authProvider allows requests without a key (dev mode)", async () => {
  const service = makeService();
  const { start, stop } = createServer({ service, startPollingLoop: false, startCleanupLoop: false });
  const server = await start(0);
  const { port } = server.address() as AddressInfo;
  const base = `http://localhost:${port}`;
  try {
    const manifest = await loadManifest("small-job.json");
    const payload = JSON.stringify({ manifest });
    const { status } = await new Promise<{ status: number }>((resolve, reject) => {
      const r = http.request(`${base}/sandbox/workloads`, {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(payload)) }
      }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode! }));
      });
      r.on("error", reject);
      r.write(payload);
      r.end();
    });
    assert.equal(status, 202);
  } finally {
    await stop();
  }
});

// ---------------------------------------------------------------------------
// ApiKeyAuthProvider unit tests
// ---------------------------------------------------------------------------

test("ApiKeyAuthProvider.fromEnv returns null when SANDBOX_API_KEYS not set", () => {
  const provider = ApiKeyAuthProvider.fromEnv({});
  assert.equal(provider, null);
});

test("ApiKeyAuthProvider.fromEnv parses SANDBOX_API_KEYS JSON", () => {
  const env = { SANDBOX_API_KEYS: JSON.stringify({ [TEST_KEY]: TEST_ACTOR }) };
  const provider = ApiKeyAuthProvider.fromEnv(env);
  assert.ok(provider instanceof ApiKeyAuthProvider);
});

test("ApiKeyAuthProvider authenticates a valid key", () => {
  const provider = new ApiKeyAuthProvider({ [TEST_KEY]: TEST_ACTOR });
  const fakeReq = { headers: { authorization: `Bearer ${TEST_KEY}` } } as any;
  const result = provider.authenticate(fakeReq);
  assert.ok(result !== null);
  assert.deepEqual(result!.actor, TEST_ACTOR);
});

test("ApiKeyAuthProvider returns null for unknown key", () => {
  const provider = new ApiKeyAuthProvider({ [TEST_KEY]: TEST_ACTOR });
  const fakeReq = { headers: { authorization: "Bearer sbx_unknown" } } as any;
  const result = provider.authenticate(fakeReq);
  assert.equal(result, null);
});

test("ApiKeyAuthProvider returns null for missing Authorization header", () => {
  const provider = new ApiKeyAuthProvider({ [TEST_KEY]: TEST_ACTOR });
  const fakeReq = { headers: {} } as any;
  const result = provider.authenticate(fakeReq);
  assert.equal(result, null);
});

test("ApiKeyAuthProvider returns null when header lacks Bearer prefix", () => {
  const provider = new ApiKeyAuthProvider({ [TEST_KEY]: TEST_ACTOR });
  const fakeReq = { headers: { authorization: TEST_KEY } } as any;
  const result = provider.authenticate(fakeReq);
  assert.equal(result, null);
});

// ---------------------------------------------------------------------------
// ISSUE-002 regression: malformed SANDBOX_API_KEYS must throw a clear Error
// ---------------------------------------------------------------------------

test("ApiKeyAuthProvider.fromEnv throws descriptive Error on malformed JSON", () => {
  const env = { SANDBOX_API_KEYS: "not-valid-json{{" };
  assert.throws(
    () => ApiKeyAuthProvider.fromEnv(env),
    (err: unknown) => {
      assert.ok(err instanceof Error, "must throw an Error");
      assert.ok(
        err.message.includes("SANDBOX_API_KEYS"),
        `error message must mention SANDBOX_API_KEYS, got: ${err.message}`
      );
      return true;
    }
  );
});
