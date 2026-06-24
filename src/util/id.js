import { randomUUID } from "node:crypto";

export function createWorkloadId() {
  return `sw_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
}
