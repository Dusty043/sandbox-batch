#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { SandboxService } from "./sandbox-service.js";
import { InMemoryWorkloadStore } from "./store/in-memory-store.js";
import { InMemoryAuditStore } from "./audit/audit-store.js";
import { createAdapter } from "./adapters/adapter-factory.js";
import { loadRuntimeConfig } from "./config/runtime-config.js";
import { defaultPolicyProfile } from "./policy/default-profile.js";
import type { Actor, Project } from "./types.js";

const defaultActor: Actor = {
  id: "user_dev_001",
  role: "developer",
  team: "ai-platform"
};

const defaultProject: Project = {
  id: "project-intake-os",
  ownerTeam: "ai-platform",
  sensitivity: "internal"
};

async function main(): Promise<void> {
  const [command, filePath] = process.argv.slice(2);

  if (!command || !filePath || !["dry-run", "submit"].includes(command)) {
    console.error("Usage:");
    console.error("  node src/cli.ts dry-run <manifest.json>");
    console.error("  node src/cli.ts submit <manifest.json>");
    process.exit(1);
  }

  const manifest = JSON.parse(await readFile(filePath, "utf8")) as unknown;
  const config = loadRuntimeConfig(process.env);
  const adapter = createAdapter(process.env);
  const service = new SandboxService({
    workloadStore: new InMemoryWorkloadStore(),
    auditStore: new InMemoryAuditStore(),
    adapter,
    policyProfile: defaultPolicyProfile,
    config
  });

  const result = command === "dry-run"
    ? await service.dryRun({ actor: defaultActor, project: defaultProject, manifest })
    : await service.submit({ actor: defaultActor, project: defaultProject, manifest });

  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
