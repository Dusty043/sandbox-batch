import { readFile } from "node:fs/promises";
import path from "node:path";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml"
};

export interface StaticFile {
  contentType: string;
  body: Buffer;
}

// Resolves a URL path to a file under publicDir, or null if missing/outside publicDir.
// Serving files by URL path is a trust boundary — a caller-controlled path must never
// escape publicDir (e.g. via "..", encoded traversal, or a symlink), so every candidate
// path is resolved and checked against publicDir before the filesystem is touched.
export async function resolveStaticFile(publicDir: string, urlPath: string): Promise<StaticFile | null> {
  const decodedPath = safeDecode(urlPath);
  if (decodedPath === null) return null;

  const relativePath = decodedPath === "/" ? "index.html" : decodedPath.replace(/^\/(ui\/)?/, "");
  const publicRoot = path.resolve(publicDir);
  const resolvedPath = path.resolve(publicRoot, relativePath);

  const withinRoot = resolvedPath === publicRoot || resolvedPath.startsWith(publicRoot + path.sep);
  if (!withinRoot) return null;

  try {
    const body = await readFile(resolvedPath);
    const contentType = CONTENT_TYPES[path.extname(resolvedPath)] ?? "application/octet-stream";
    return { contentType, body };
  } catch {
    return null;
  }
}

function safeDecode(urlPath: string): string | null {
  try {
    return decodeURIComponent(urlPath);
  } catch {
    return null;
  }
}
