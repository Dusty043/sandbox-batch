import http from "node:http";
import type { Actor } from "../types.js";

export interface AuthResult {
  actor: Actor;
}

export interface AuthProvider {
  authenticate(req: http.IncomingMessage): AuthResult | null;
}

export class ApiKeyAuthProvider implements AuthProvider {
  private keys: Map<string, Actor>;

  constructor(keys: Record<string, Actor>) {
    this.keys = new Map(Object.entries(keys));
  }

  authenticate(req: http.IncomingMessage): AuthResult | null {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) return null;
    const key = header.slice(7).trim();
    const actor = this.keys.get(key);
    if (!actor) return null;
    return { actor };
  }

  static fromEnv(env: NodeJS.ProcessEnv = process.env): ApiKeyAuthProvider | null {
    const raw = env.SANDBOX_API_KEYS;
    if (!raw) return null;
    let parsed: Record<string, Actor>;
    try {
      parsed = JSON.parse(raw) as Record<string, Actor>;
    } catch {
      throw new Error(
        "SANDBOX_API_KEYS is not valid JSON. Expected format: " +
        '\'{"<key>": {"id": "<id>", "role": "<role>", "team": "<team>"}}\''
      );
    }
    return new ApiKeyAuthProvider(parsed);
  }
}
