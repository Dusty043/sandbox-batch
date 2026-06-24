import { randomUUID } from "node:crypto";

export function createWorkloadId(): string {
  return `sw_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
}
