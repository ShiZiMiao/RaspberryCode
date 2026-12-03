import { join } from "node:path";

import type { FileSystemPort, TraceContext } from "@raspberrycode/contracts";

import { deleteGlobalMemoryFact } from "./global-delete.js";
import {
  parseGlobalFact,
  serializeGlobalFact,
  type GlobalMemoryFact,
  type GlobalMemoryType,
  type GlobalReferenceKind,
} from "./global-fact.js";
import {
  resolveGlobalCandidatesRoot,
  resolveGlobalMemoryRoot,
  resolveGlobalRejectedRoot,
} from "./global-root.js";
import { isGlobalMemoryStale } from "./global-stale.js";
import { readGlobalMemoryFacts, rebuildGlobalMemoryIndex } from "./global-write.js";

const GLOBAL_MEMORY_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/u;

export interface GlobalMemorySummary {
  name: string;
  description: string;
  type: GlobalMemoryType;
  explicit: boolean;
  stale: boolean;
  lastVerifiedAt: string;
  modifiedAt: string;
  referenceKind?: GlobalReferenceKind;
}

export interface GlobalMemoryStatus {
  enabled: boolean;
  rootDir: string;
  count: number;
  staleCount: number;
  candidateCount: number;
  rejectedCount: number;
}

export async function listGlobalMemories(input: {
  fileSystem: FileSystemPort;
  cliStorageRoot: string;
  nowMs?: number;
}): Promise<GlobalMemorySummary[]> {
  const rootDir = resolveGlobalMemoryRoot({ cliStorageRoot: input.cliStorageRoot });
  const facts = await readGlobalMemoryFacts({ fileSystem: input.fileSystem, rootDir });
  const nowMs = input.nowMs ?? Date.now();
  return facts
    .map((fact) => toSummary(fact, nowMs))
    .sort((left, right) => left.name.localeCompare(right.name, "en"));
}

export async function readGlobalMemory(input: {
  fileSystem: FileSystemPort;
  cliStorageRoot: string;
  name: string;
  nowMs?: number;
}): Promise<{ summary: GlobalMemorySummary; content: string } | undefined> {
  if (!isValidGlobalMemoryName(input.name)) return undefined;
  const rootDir = resolveGlobalMemoryRoot({ cliStorageRoot: input.cliStorageRoot });
  const filePath = join(rootDir, `${input.name}.md`);
  try {
    const read = await input.fileSystem.readTextFile({ path: filePath });
    const fact = parseGlobalFact(read.content);
    if (!fact) return undefined;
    return {
      summary: toSummary(fact, input.nowMs ?? Date.now()),
      content: read.content,
    };
  } catch {
    return undefined;
  }
}

export async function deleteGlobalMemory(input: {
  fileSystem: FileSystemPort;
  cliStorageRoot: string;
  name: string;
  nowMs?: number;
  machineId?: string;
  trace?: TraceContext;
}): Promise<boolean> {
  if (!isValidGlobalMemoryName(input.name)) return false;
  const rootDir = resolveGlobalMemoryRoot({ cliStorageRoot: input.cliStorageRoot });
  const filePath = join(rootDir, `${input.name}.md`);
  let fact: GlobalMemoryFact | undefined;
  try {
    const read = await input.fileSystem.readTextFile({ path: filePath });
    fact = parseGlobalFact(read.content);
  } catch {
    return false;
  }
  if (!fact) return false;
  await deleteGlobalMemoryFact({
    fileSystem: input.fileSystem,
    memoryRoot: rootDir,
    rejectedRoot: resolveGlobalRejectedRoot({ cliStorageRoot: input.cliStorageRoot }),
    name: fact.name,
    description: fact.description,
    nowMs: input.nowMs ?? Date.now(),
    ...(input.machineId ? { machineId: input.machineId } : {}),
    trace: input.trace,
  });
  return true;
}

export async function verifyGlobalMemory(input: {
  fileSystem: FileSystemPort;
  cliStorageRoot: string;
  name: string;
  nowMs?: number;
  trace?: TraceContext;
}): Promise<boolean> {
  if (!isValidGlobalMemoryName(input.name)) return false;
  const rootDir = resolveGlobalMemoryRoot({ cliStorageRoot: input.cliStorageRoot });
  const filePath = join(rootDir, `${input.name}.md`);
  let fact: GlobalMemoryFact | undefined;
  try {
    const read = await input.fileSystem.readTextFile({ path: filePath });
    fact = parseGlobalFact(read.content);
  } catch {
    return false;
  }
  if (!fact) return false;
  const timestamp = new Date(input.nowMs ?? Date.now()).toISOString();
  await input.fileSystem.writeTextFile({
    path: filePath,
    content: serializeGlobalFact({
      ...fact,
      lastVerifiedAt: timestamp,
      modifiedAt: timestamp,
    }),
    createParents: true,
    atomic: true,
    trace: input.trace,
  });
  await rebuildGlobalMemoryIndex({
    fileSystem: input.fileSystem,
    rootDir,
    trace: input.trace,
  });
  return true;
}

export async function getGlobalMemoryStatus(input: {
  fileSystem: FileSystemPort;
  cliStorageRoot: string;
  enabled: boolean;
  nowMs?: number;
}): Promise<GlobalMemoryStatus> {
  const rootDir = resolveGlobalMemoryRoot({ cliStorageRoot: input.cliStorageRoot });
  const nowMs = input.nowMs ?? Date.now();
  const facts = await readGlobalMemoryFacts({ fileSystem: input.fileSystem, rootDir });
  const candidateCount = await countMarkdownFiles(
    input.fileSystem,
    resolveGlobalCandidatesRoot({ cliStorageRoot: input.cliStorageRoot }),
  );
  const rejectedCount = await countMarkdownFiles(
    input.fileSystem,
    resolveGlobalRejectedRoot({ cliStorageRoot: input.cliStorageRoot }),
  );
  return {
    enabled: input.enabled,
    rootDir,
    count: facts.length,
    staleCount: facts.filter((fact) => isGlobalMemoryStale(fact, nowMs)).length,
    candidateCount,
    rejectedCount,
  };
}

function toSummary(fact: GlobalMemoryFact, nowMs: number): GlobalMemorySummary {
  return {
    name: fact.name,
    description: fact.description,
    type: fact.type,
    explicit: fact.explicit,
    stale: isGlobalMemoryStale(fact, nowMs),
    lastVerifiedAt: fact.lastVerifiedAt,
    modifiedAt: fact.modifiedAt,
    ...(fact.referenceKind ? { referenceKind: fact.referenceKind } : {}),
  };
}

function isValidGlobalMemoryName(name: string): boolean {
  return GLOBAL_MEMORY_NAME_PATTERN.test(name);
}

async function countMarkdownFiles(
  fileSystem: FileSystemPort,
  rootDir: string,
): Promise<number> {
  try {
    const entries = await fileSystem.listDirectory({ path: rootDir });
    return entries.entries.filter(
      (entry) => entry.kind === "file" && entry.name.endsWith(".md"),
    ).length;
  } catch {
    return 0;
  }
}
