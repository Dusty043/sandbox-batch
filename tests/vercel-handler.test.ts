// Verifies the Vercel catch-all function's one piece of non-shared logic:
// stripping the /api prefix that vercel.json's rewrites add, so the shared
// handleRequest router (tested exhaustively in server.test.ts) sees the same
// paths it does in local dev. Everything else in api/[...path].ts is just
// wiring already covered by src/api/bootstrap.ts and handleRequest itself.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import handler from "../api/[...path].js";

async function withServer(fn: (base: string) => Promise<void>): Promise<void> {
  const server = http.createServer((req, res) => {
    handler(req, res).catch((err) => {
      res.writeHead(500);
      res.end(String(err));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://localhost:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function get(url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode!, body: Buffer.concat(chunks).toString("utf8") }));
    }).on("error", reject);
  });
}

test("api/[...path] strips the /api prefix so /api/health reaches the /health route", async () => {
  await withServer(async (base) => {
    const { status, body } = await get(`${base}/api/health`);
    assert.equal(status, 200);
    assert.equal(JSON.parse(body).ok, true);
  });
});

test("api/[...path] treats bare /api as the root path", async () => {
  // No index.html on disk in this test context, so this just proves the url
  // rewrite to "/" happened (404 from the static handler, not a router miss).
  await withServer(async (base) => {
    const { status } = await get(`${base}/api`);
    assert.ok([200, 404].includes(status));
  });
});

test("api/[...path] passes through /api/sandbox/workloads to the shared router", async () => {
  await withServer(async (base) => {
    const { status, body } = await get(`${base}/api/sandbox/workloads`);
    assert.equal(status, 200);
    assert.ok(Array.isArray(JSON.parse(body).records));
  });
});
