import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { validateAndNormalizeManifest } from "../src/domain/manifest.js";

const smallJob = JSON.parse(
  await readFile(new URL("../examples/workloads/small-job.json", import.meta.url), "utf8")
) as unknown;

test("valid manifest normalizes optional defaults", () => {
  const raw = JSON.parse(JSON.stringify(smallJob)) as Record<string, unknown>;
  delete (raw.spec as Record<string, unknown>).logs;
  delete ((raw.spec as Record<string, unknown>).network as Record<string, unknown>).ports;

  const result = validateAndNormalizeManifest(raw);

  assert.equal(result.ok, true);
  if (!result.ok) throw new Error();
  assert.equal(result.manifest.spec.logs.retentionDays, 14);
  assert.deepEqual(result.manifest.spec.network.ports, []);
});

test("invalid manifest returns path-specific validation errors", () => {
  const raw = JSON.parse(JSON.stringify(smallJob)) as Record<string, unknown>;
  delete ((raw.spec as Record<string, unknown>).image as Record<string, unknown>).uri;
  ((raw.spec as Record<string, unknown>).lifecycle as Record<string, unknown>).ttlHours = 0;

  const result = validateAndNormalizeManifest(raw);

  assert.equal(result.ok, false);
  if (result.ok) throw new Error();
  assert.ok(result.errors.some((error) => error.path === "spec.image.uri"));
  assert.ok(result.errors.some((error) => error.path === "spec.lifecycle.ttlHours"));
});
