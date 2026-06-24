import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { validateAndNormalizeManifest } from "../src/domain/manifest.js";

const smallJob = JSON.parse(await readFile(new URL("../examples/workloads/small-job.json", import.meta.url), "utf8"));

test("valid manifest normalizes optional defaults", () => {
  const raw = structuredClone(smallJob);
  delete raw.spec.logs;
  delete raw.spec.network.ports;

  const result = validateAndNormalizeManifest(raw);

  assert.equal(result.ok, true);
  assert.equal(result.manifest.spec.logs.retentionDays, 14);
  assert.deepEqual(result.manifest.spec.network.ports, []);
});

test("invalid manifest returns path-specific validation errors", () => {
  const raw = structuredClone(smallJob);
  delete raw.spec.image.uri;
  raw.spec.lifecycle.ttlHours = 0;

  const result = validateAndNormalizeManifest(raw);

  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.path === "spec.image.uri"));
  assert.ok(result.errors.some((error) => error.path === "spec.lifecycle.ttlHours"));
});
