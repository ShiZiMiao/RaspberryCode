import { join } from "node:path";

import type { FileSystemPort, TraceContext } from "@raspberrycode/contracts";

import {
  scanGlobalCandidateEvents,
  type GlobalCandidateEvent,
} from "./global-candidates.js";
import {
  serializeGlobalFact,
  type GlobalMemoryFact,
  type GlobalMemorySource,
} from "./global-fact.js";
import { isGlobalMemoryRejected, readGlobalTombstones } from "./global-tombstone.js";
import { readGlobalMemoryFacts, rebuildGlobalMemoryIndex } from "./global-write.js";
import { redactSecrets } from "./secret-sanitizer.js";

const CANDIDATE_WINDOW_DAYS = 180;
const DAY_MS = 86_400_000;
const MAX_SOURCES = 20;

export interface GlobalPromotionResult {
  promoted: string[];
  skipped: string[];
}

export async function promoteGlobalMemoryCandidates(input: {
  fileSystem: FileSystemPort;
  memoryRoot: string;
  candidatesRoot: string;
  rejectedRoot: string;
  nowMs: number;
  trace?: TraceContext;
}): Promise<GlobalPromotionResult> {
  const [candidates, tombstones, existingFacts] = await Promise.all([
    scanGlobalCandidateEvents({
      fileSystem: input.fileSystem,
      rootDir: input.candidatesRoot,
    }),
    readGlobalTombstones({
      fileSystem: input.fileSystem,
      rootDir: input.rejectedRoot,
    }),
    readGlobalMemoryFacts({
      fileSystem: input.fileSystem,
      rootDir: input.memoryRoot,
    }),
  ]);

  const existingByName = new Map(existingFacts.map((fact) => [fact.name, fact]));
  const groups = groupCandidates(candidates, input.nowMs);
  const promoted: string[] = [];
  const skipped: string[] = [];

  for (const [name, group] of groups) {
    if (isGlobalMemoryRejected(tombstones, name)) {
      skipped.push(name);
      continue;
    }
    const explicit = group.some((event) => event.explicit);
    const distinctProjects = new Set(group.map((event) => event.projectKey));
    if (!explicit && distinctProjects.size < 2) {
      skipped.push(name);
      continue;
    }
    const existing = existingByName.get(name);
    if (existing?.explicit && !explicit) {
      skipped.push(name);
      continue;
    }

    const fact = buildFactFromCandidates(name, group, existing, input.nowMs);
    await input.fileSystem.writeTextFile({
      path: join(input.memoryRoot, `${name}.md`),
      content: serializeGlobalFact(fact),
      createParents: true,
      atomic: true,
      trace: input.trace,
    });
    promoted.push(name);
  }

  if (promoted.length > 0) {
    await rebuildGlobalMemoryIndex({
      fileSystem: input.fileSystem,
      rootDir: input.memoryRoot,
      trace: input.trace,
    });
  }

  return { promoted, skipped };
}

function groupCandidates(
  candidates: readonly GlobalCandidateEvent[],
  nowMs: number,
): Map<string, GlobalCandidateEvent[]> {
  const cutoff = nowMs - CANDIDATE_WINDOW_DAYS * DAY_MS;
  const groups = new Map<string, GlobalCandidateEvent[]>();
  for (const event of candidates) {
    const observedAtMs = Date.parse(event.observedAt);
    if (!Number.isFinite(observedAtMs) || observedAtMs < cutoff) continue;
    const group = groups.get(event.name) ?? [];
    group.push(event);
    groups.set(event.name, group);
  }
  for (const group of groups.values()) {
    group.sort((left, right) => left.observedAt.localeCompare(right.observedAt));
  }
  return groups;
}

function buildFactFromCandidates(
  name: string,
  group: readonly GlobalCandidateEvent[],
  existing: GlobalMemoryFact | undefined,
  nowMs: number,
): GlobalMemoryFact {
  const latest = group[group.length - 1]!;
  const timestamp = new Date(nowMs).toISOString();
  return {
    name,
    description: redactSecrets(latest.description).text,
    type: latest.type,
    body: redactSecrets(latest.body).text,
    explicit: group.some((event) => event.explicit),
    lastVerifiedAt: timestamp,
    modifiedAt: timestamp,
    sources: mergeSources(existing?.sources ?? [], group),
    ...(latest.referenceKind ? { referenceKind: latest.referenceKind } : {}),
  };
}

function mergeSources(
  existing: readonly GlobalMemorySource[],
  group: readonly GlobalCandidateEvent[],
): GlobalMemorySource[] {
  const byKey = new Map<string, GlobalMemorySource>();
  for (const source of existing) {
    byKey.set(`${source.projectKey}\u0000${source.sessionId}`, source);
  }
  for (const event of group) {
    const key = `${event.projectKey}\u0000${event.sessionId}`;
    const current = byKey.get(key);
    if (current) {
      byKey.set(key, {
        ...current,
        lastSeenAt: event.observedAt,
        evidenceCount: current.evidenceCount + 1,
      });
    } else {
      byKey.set(key, {
        projectKey: event.projectKey,
        sessionId: event.sessionId,
        firstSeenAt: event.observedAt,
        lastSeenAt: event.observedAt,
        evidenceCount: 1,
      });
    }
  }
  return [...byKey.values()].slice(-MAX_SOURCES);
}
