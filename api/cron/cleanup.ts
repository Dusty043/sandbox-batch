import type { IncomingMessage, ServerResponse } from "node:http";
import { createProdService } from "../../src/api/bootstrap.js";

// Built once per cold start; reused across warm invocations of this function.
const { service } = createProdService(process.env);

// Vercel signs cron-triggered requests with Authorization: Bearer $CRON_SECRET
// automatically — this is the only thing standing between this endpoint and
// anyone who finds the URL, since cron endpoints are otherwise public.
export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    res.writeHead(401, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "unauthorized" }));
    return;
  }

  const cleaned = await service.cleanupExpired();
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ cleaned: cleaned.length }));
}
