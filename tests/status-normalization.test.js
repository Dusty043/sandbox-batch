import test from "node:test";
import assert from "node:assert/strict";
import { mapProviderStatus } from "../src/sandbox-service.js";

// AWS Batch pre-run statuses → "submitted"
test("SUBMITTED maps to submitted", () => {
  assert.equal(mapProviderStatus("SUBMITTED"), "submitted");
});

test("PENDING maps to submitted", () => {
  assert.equal(mapProviderStatus("PENDING"), "submitted");
});

test("RUNNABLE maps to submitted", () => {
  assert.equal(mapProviderStatus("RUNNABLE"), "submitted");
});

// AWS Batch running statuses → "running"
test("STARTING maps to running", () => {
  assert.equal(mapProviderStatus("STARTING"), "running");
});

test("RUNNING maps to running", () => {
  assert.equal(mapProviderStatus("RUNNING"), "running");
});

// Terminal statuses (uppercase AWS Batch)
test("SUCCEEDED maps to succeeded", () => {
  assert.equal(mapProviderStatus("SUCCEEDED"), "succeeded");
});

test("FAILED maps to failed", () => {
  assert.equal(mapProviderStatus("FAILED"), "failed");
});

test("CANCELLED maps to cancelled", () => {
  assert.equal(mapProviderStatus("CANCELLED"), "cancelled");
});

// Lowercase mock adapter statuses preserved
test("running (lowercase) maps to running", () => {
  assert.equal(mapProviderStatus("running"), "running");
});

test("succeeded (lowercase) maps to succeeded", () => {
  assert.equal(mapProviderStatus("succeeded"), "succeeded");
});

test("failed (lowercase) maps to failed", () => {
  assert.equal(mapProviderStatus("failed"), "failed");
});

test("cancelled (lowercase) maps to cancelled", () => {
  assert.equal(mapProviderStatus("cancelled"), "cancelled");
});

// Unknown / garbage → "submitted" (safe default)
test("unknown string maps to submitted", () => {
  assert.equal(mapProviderStatus("BOGUS"), "submitted");
});

test("undefined maps to submitted", () => {
  assert.equal(mapProviderStatus(undefined), "submitted");
});

test("empty string maps to submitted", () => {
  assert.equal(mapProviderStatus(""), "submitted");
});
