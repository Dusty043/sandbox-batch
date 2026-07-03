import { SandboxService } from "../sandbox-service.js";
import { createStores } from "../store/select-stores.js";
import { createAdapter } from "../adapters/adapter-factory.js";
import { loadRuntimeConfig } from "../config/runtime-config.js";
import { defaultPolicyProfile } from "../policy/default-profile.js";
import { ApiKeyAuthProvider } from "../auth/api-key-auth.js";
import type { AuthProvider } from "../auth/api-key-auth.js";
import type { RuntimeConfig } from "../types.js";

// Builds the same SandboxService wiring for every entry point that runs
// against real storage/adapters — the local-dev server, the Vercel catch-all
// function, and the Vercel cron function. Each Vercel function file calls
// this once at module scope so it only re-runs on a cold start, not per request.
export function createProdService(env: NodeJS.ProcessEnv = process.env): {
  service: SandboxService;
  authProvider: AuthProvider | null;
  config: RuntimeConfig;
} {
  const config = loadRuntimeConfig(env);
  const adapter = createAdapter(env);
  const { workloadStore, auditStore } = createStores(env);
  const service = new SandboxService({
    workloadStore,
    auditStore,
    adapter,
    policyProfile: defaultPolicyProfile,
    config
  });
  const authProvider = ApiKeyAuthProvider.fromEnv(env);
  return { service, authProvider, config };
}
