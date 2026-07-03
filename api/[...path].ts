import type { IncomingMessage, ServerResponse } from "node:http";
import { handleRequest } from "../src/api/server.js";
import { createProdService } from "../src/api/bootstrap.js";

// Built once per cold start; reused across warm invocations of this function.
const { service, authProvider, config } = createProdService(process.env);

export default function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // vercel.json rewrites /sandbox/*, /health, /admin/* to /api/..., so this
  // function (mounted at /api/[...path]) sees req.url prefixed with /api —
  // strip it so the shared router's own path matching (/sandbox/..., /health,
  // /admin/...) works unchanged from local dev.
  if (req.url === "/api") {
    req.url = "/";
  } else if (req.url?.startsWith("/api/")) {
    req.url = req.url.slice(4);
  }

  return handleRequest(req, res, {
    service,
    authProvider,
    mockControlsEnabled: config.adapterType === "mock"
  });
}
