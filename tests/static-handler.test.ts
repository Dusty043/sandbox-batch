import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { resolveStaticFile } from "../src/api/static-handler.js";

async function withPublicDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), "sandbox-public-"));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("resolveStaticFile serves index.html for /", async () => {
  await withPublicDir(async (dir) => {
    await writeFile(path.join(dir, "index.html"), "<h1>hi</h1>");
    const result = await resolveStaticFile(dir, "/");
    assert.ok(result);
    assert.equal(result!.contentType, "text/html; charset=utf-8");
    assert.equal(result!.body.toString("utf8"), "<h1>hi</h1>");
  });
});

test("resolveStaticFile serves nested files under /ui/", async () => {
  await withPublicDir(async (dir) => {
    await writeFile(path.join(dir, "app.js"), "console.log(1);");
    const result = await resolveStaticFile(dir, "/ui/app.js");
    assert.ok(result);
    assert.equal(result!.contentType, "text/javascript; charset=utf-8");
  });
});

test("resolveStaticFile returns null for a missing file", async () => {
  await withPublicDir(async (dir) => {
    const result = await resolveStaticFile(dir, "/ui/does-not-exist.js");
    assert.equal(result, null);
  });
});

test("resolveStaticFile rejects path traversal", async () => {
  await withPublicDir(async (dir) => {
    // A file that genuinely exists just outside the public dir — traversal
    // must not be able to read it even though it's a real, readable file.
    const secretPath = path.join(path.dirname(dir), "secret.txt");
    await writeFile(secretPath, "top secret");
    try {
      const result = await resolveStaticFile(dir, "/ui/../../secret.txt");
      assert.equal(result, null);

      const encoded = await resolveStaticFile(dir, "/ui/%2e%2e/%2e%2e/secret.txt");
      assert.equal(encoded, null);
    } finally {
      await rm(secretPath, { force: true });
    }
  });
});

test("resolveStaticFile serves css with the right content type", async () => {
  await withPublicDir(async (dir) => {
    await writeFile(path.join(dir, "styles.css"), "body{}");
    const result = await resolveStaticFile(dir, "/ui/styles.css");
    assert.ok(result);
    assert.equal(result!.contentType, "text/css; charset=utf-8");
  });
});
