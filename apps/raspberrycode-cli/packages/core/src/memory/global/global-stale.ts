import type { GlobalMemoryFact } from "./global-fact.js";

export const GLOBAL_MEMORY_STALE_DAYS = 180;
export const GLOBAL_REFERENCE_STALE_DAYS = 90;

const DAY_MS = 86_400_000;

export function isGlobalMemoryStale(
  fact: Pick<GlobalMemoryFact, "explicit" | "type" | "lastVerifiedAt">,
  nowMs: number,
): boolean {
  if (fact.explicit) return false;
  const days =
    fact.type === "reference" ? GLOBAL_REFERENCE_STALE_DAYS : GLOBAL_MEMORY_STALE_DAYS;
  const lastVerifiedAtMs = Date.parse(fact.lastVerifiedAt);
  if (!Number.isFinite(lastVerifiedAtMs)) return true;
  return nowMs - lastVerifiedAtMs > days * DAY_MS;
}

export function markGlobalMemoryVerified(
  fact: GlobalMemoryFact,
  nowMs: number,
): GlobalMemoryFact {
  const timestamp = new Date(nowMs).toISOString();
  return {
    ...fact,
    lastVerifiedAt: timestamp,
    modifiedAt: timestamp,
  };
}
