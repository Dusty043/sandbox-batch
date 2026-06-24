import type { Manifest, ManifestPatch, ValidationError, ValidationResult } from "../types.js";

const WORKLOAD_TYPES = new Set(["job", "service", "scheduled", "crashbox"]);
const RESOURCE_PRESETS = new Set(["tiny", "small", "medium", "large"]);
const NETWORK_EXPOSURES = new Set(["none", "private", "public"]);
const PERSISTENCE_MODES = new Set(["ephemeral", "artifact", "volume"]);

export function validateAndNormalizeManifest(raw: unknown): ValidationResult {
  const errors: ValidationError[] = [];

  if (!isObject(raw)) {
    return { ok: false, errors: [{ path: "$", message: "Manifest must be a JSON object." }] };
  }

  const manifest = deepClone(raw as Record<string, unknown>);

  requireString(errors, manifest, "apiVersion", { equals: "sandbox/v1" });
  requireString(errors, manifest, "kind", { equals: "Workload" });

  requireObject(errors, manifest, "metadata");
  requireString(errors, manifest, "metadata.name");
  requireString(errors, manifest, "metadata.owner");
  requireString(errors, manifest, "metadata.project");

  requireObject(errors, manifest, "spec");
  requireString(errors, manifest, "spec.type", { oneOf: WORKLOAD_TYPES });
  requireObject(errors, manifest, "spec.image");
  requireString(errors, manifest, "spec.image.uri");

  if (hasPath(manifest, "spec.command")) {
    requireStringArray(errors, manifest, "spec.command");
  }

  if (hasPath(manifest, "spec.env")) {
    requireStringRecord(errors, manifest, "spec.env");
  } else if (isObject(getPath(manifest, "spec"))) {
    setPath(manifest, "spec.env", {});
  }

  if (hasPath(manifest, "spec.secrets")) {
    requireSecretRefs(errors, manifest, "spec.secrets");
  } else if (isObject(getPath(manifest, "spec"))) {
    setPath(manifest, "spec.secrets", []);
  }

  requireObject(errors, manifest, "spec.resources");
  requireString(errors, manifest, "spec.resources.preset", { oneOf: RESOURCE_PRESETS });

  requireObject(errors, manifest, "spec.network");
  requireString(errors, manifest, "spec.network.exposure", { oneOf: NETWORK_EXPOSURES });
  if (hasPath(manifest, "spec.network.ports")) {
    requirePositiveIntegerArray(errors, manifest, "spec.network.ports");
  } else if (isObject(getPath(manifest, "spec.network"))) {
    setPath(manifest, "spec.network.ports", []);
  }

  requireObject(errors, manifest, "spec.persistence");
  requireString(errors, manifest, "spec.persistence.mode", { oneOf: PERSISTENCE_MODES });

  if (!hasPath(manifest, "spec.artifacts")) {
    setPath(manifest, "spec.artifacts", { collect: [], retentionDays: 7 });
  } else {
    requireObject(errors, manifest, "spec.artifacts");
    if (hasPath(manifest, "spec.artifacts.collect")) {
      requireStringArray(errors, manifest, "spec.artifacts.collect");
    } else if (isObject(getPath(manifest, "spec.artifacts"))) {
      setPath(manifest, "spec.artifacts.collect", []);
    }
    if (hasPath(manifest, "spec.artifacts.retentionDays")) {
      requirePositiveInteger(errors, manifest, "spec.artifacts.retentionDays");
    } else if (isObject(getPath(manifest, "spec.artifacts"))) {
      setPath(manifest, "spec.artifacts.retentionDays", 7);
    }
  }

  if (!hasPath(manifest, "spec.logs")) {
    setPath(manifest, "spec.logs", { retentionDays: 14 });
  } else {
    requireObject(errors, manifest, "spec.logs");
    if (hasPath(manifest, "spec.logs.retentionDays")) {
      requirePositiveInteger(errors, manifest, "spec.logs.retentionDays");
    } else if (isObject(getPath(manifest, "spec.logs"))) {
      setPath(manifest, "spec.logs.retentionDays", 14);
    }
  }

  requireObject(errors, manifest, "spec.lifecycle");
  requirePositiveInteger(errors, manifest, "spec.lifecycle.ttlHours");
  requirePositiveInteger(errors, manifest, "spec.lifecycle.maxRuntimeMinutes");
  if (hasPath(manifest, "spec.lifecycle.retryAttempts")) {
    requireNonNegativeInteger(errors, manifest, "spec.lifecycle.retryAttempts");
  } else if (isObject(getPath(manifest, "spec.lifecycle"))) {
    setPath(manifest, "spec.lifecycle.retryAttempts", 0);
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, manifest: manifest as unknown as Manifest };
}

export function applyManifestPatches(manifest: Manifest, patches: ManifestPatch[]): Manifest {
  const next = deepClone(manifest as unknown as Record<string, unknown>);
  for (const patch of patches) {
    if (patch.op !== "replace") {
      throw new Error(`Unsupported patch op: ${patch.op}`);
    }
    const path = patch.path.replace(/^\//, "").replaceAll("/", ".");
    setPath(next, path, patch.value);
  }
  return next as unknown as Manifest;
}

export function getManifestSummary(manifest: Manifest) {
  return {
    name: manifest.metadata.name,
    owner: manifest.metadata.owner,
    project: manifest.metadata.project,
    type: manifest.spec.type,
    imageUri: manifest.spec.image.uri,
    resourcePreset: manifest.spec.resources.preset,
    networkExposure: manifest.spec.network.exposure,
    persistenceMode: manifest.spec.persistence.mode,
    ttlHours: manifest.spec.lifecycle.ttlHours,
    maxRuntimeMinutes: manifest.spec.lifecycle.maxRuntimeMinutes,
  };
}

type StringOptions = {
  equals?: string;
  oneOf?: Set<string>;
};

function requireObject(errors: ValidationError[], obj: Record<string, unknown>, path: string): void {
  const value = getPath(obj, path);
  if (!isObject(value)) {
    errors.push({ path, message: "Expected object." });
  }
}

function requireString(errors: ValidationError[], obj: Record<string, unknown>, path: string, options: StringOptions = {}): void {
  const value = getPath(obj, path);
  if (typeof value !== "string" || value.trim() === "") {
    errors.push({ path, message: "Expected non-empty string." });
    return;
  }

  if (options.equals && value !== options.equals) {
    errors.push({ path, message: `Expected value to equal '${options.equals}'.` });
  }

  if (options.oneOf && !options.oneOf.has(value)) {
    errors.push({ path, message: `Expected one of: ${Array.from(options.oneOf).join(", ")}.` });
  }
}

function requirePositiveInteger(errors: ValidationError[], obj: Record<string, unknown>, path: string): void {
  const value = getPath(obj, path);
  if (!Number.isInteger(value) || (value as number) <= 0) {
    errors.push({ path, message: "Expected positive integer." });
  }
}

function requireNonNegativeInteger(errors: ValidationError[], obj: Record<string, unknown>, path: string): void {
  const value = getPath(obj, path);
  if (!Number.isInteger(value) || (value as number) < 0) {
    errors.push({ path, message: "Expected non-negative integer." });
  }
}

function requireStringArray(errors: ValidationError[], obj: Record<string, unknown>, path: string): void {
  const value = getPath(obj, path);
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
    errors.push({ path, message: "Expected array of strings." });
  }
}

function requirePositiveIntegerArray(errors: ValidationError[], obj: Record<string, unknown>, path: string): void {
  const value = getPath(obj, path);
  if (!Array.isArray(value) || value.some((entry) => !Number.isInteger(entry) || entry <= 0)) {
    errors.push({ path, message: "Expected array of positive integers." });
  }
}

function requireStringRecord(errors: ValidationError[], obj: Record<string, unknown>, path: string): void {
  const value = getPath(obj, path);
  if (!isObject(value)) {
    errors.push({ path, message: "Expected object with string values." });
    return;
  }

  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry !== "string") {
      errors.push({ path: `${path}.${key}`, message: "Expected string value." });
    }
  }
}

function requireSecretRefs(errors: ValidationError[], obj: Record<string, unknown>, path: string): void {
  const value = getPath(obj, path);
  if (!Array.isArray(value)) {
    errors.push({ path, message: "Expected array of secret references." });
    return;
  }

  (value as unknown[]).forEach((secret, index) => {
    if (!isObject(secret)) {
      errors.push({ path: `${path}.${index}`, message: "Expected secret reference object." });
      return;
    }
    const s = secret as Record<string, unknown>;
    if (typeof s.name !== "string" || (s.name as string).trim() === "") {
      errors.push({ path: `${path}.${index}.name`, message: "Expected non-empty string." });
    }
    if (typeof s.source !== "string" || (s.source as string).trim() === "") {
      errors.push({ path: `${path}.${index}.source`, message: "Expected non-empty string." });
    }
  });
}

export function getPath(obj: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((current, key) => {
    if (current == null || typeof current !== "object" || Array.isArray(current)) return undefined;
    return (current as Record<string, unknown>)[key];
  }, obj);
}

export function hasPath(obj: Record<string, unknown>, path: string): boolean {
  return getPath(obj, path) !== undefined;
}

export function setPath(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split(".");
  let current = obj;
  for (let index = 0; index < parts.length - 1; index++) {
    const key = parts[index];
    if (!isObject(current[key])) {
      current[key] = {};
    }
    current = current[key] as Record<string, unknown>;
  }
  current[parts[parts.length - 1]] = value;
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
