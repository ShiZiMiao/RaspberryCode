import type { FileSystemPort, TraceContext } from "@raspberrycode/contracts";
import { parse as parseYaml } from "yaml";

import {
  parseGlobalFact,
  type GlobalMemoryType,
  type GlobalReferenceKind,
} from "./global-fact.js";

export interface GlobalCandidateEvent {
  name: string;
  description: string;
  type: GlobalMemoryType;
  body: string;
  projectKey: string;
  sessionId: string;
  observedAt: string;
  explicit: boolean;
  referenceKind?: GlobalReferenceKind;
}

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u;

export function serializeGlobalCandidateEvent(event: GlobalCandidateEvent): string {
  return [
    "---",
    `name: ${quote(event.name)}`,
    `description: ${quote(event.description)}`,
    "metadata:",
    "  node_type: memory_candidate",
    `  type: ${event.type}`,
    "  scope: global",
    `  projectKey: ${quote(event.projectKey)}`,
    `  sessionId: ${quote(event.sessionId)}`,
    `  observedAt: ${quote(event.observedAt)}`,
    `  explicit: ${event.explicit ? "true" : "false"}`,
    ...(event.referenceKind ? [`  referenceKind: ${event.referenceKind}`] : []),
    "---",
    "",
    event.body.trim(),
    "",
  ].join("\n");
}

export function parseGlobalCandidateEvent(content: string): GlobalCandidateEvent | undefined {
  const normalized = content.replace(/^\uFEFF/u, "").replace(/\r\n/gu, "\n");
  const match = FRONTMATTER_PATTERN.exec(normalized);
  if (!match) return undefined;

  let parsed: unknown;
  try {
    parsed = parseYaml(match[1]!);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;

  const name = stringValue(parsed.name);
  const description = stringValue(parsed.description);
  const metadata = isRecord(parsed.metadata) ? parsed.metadata : undefined;
  if (!name || !description || !metadata) return undefined;
  if (!isGlobalMemoryType(metadata.type)) return undefined;

  const projectKey = stringValue(metadata.projectKey);
  const sessionId = stringValue(metadata.sessionId);
  const observedAt = stringValue(metadata.observedAt);
  if (!projectKey || !sessionId || !observedAt) return undefined;

  const referenceKind = isGlobalReferenceKind(metadata.referenceKind)
    ? metadata.referenceKind
    : undefined;

  return {
    name,
    description,
    type: metadata.type,
    body: normalized.slice(match[0].length).trim(),
    projectKey,
    sessionId,
    observedAt,
    explicit: metadata.explicit === true,
    ...(referenceKind ? { referenceKind } : {}),
  };
}

export async function writeGlobalCandidateEvent(input: {
  fileSystem: FileSystemPort;
  rootDir: string;
  event: GlobalCandidateEvent;
  trace?: TraceContext;
}): Promise<string> {
  const fileName = `${sanitizeFileSegment(input.event.observedAt)}-${sanitizeFileSegment(
    input.event.sessionId,
  )}-${sanitizeFileSegment(input.event.name)}.md`;
  const filePath = `${input.rootDir}/${fileName}`;
  await input.fileSystem.writeTextFile({
    path: filePath,
    content: serializeGlobalCandidateEvent(input.event),
    createParents: true,
    atomic: true,
    trace: input.trace,
  });
  return filePath;
}

export async function writeGlobalCandidatesFromProjectMemory(input: {
  fileSystem: FileSystemPort;
  projectMemoryRoot: string;
  candidatesRoot: string;
  projectKey: string;
  sessionId: string;
  observedAt: string;
  types?: readonly GlobalMemoryType[];
  referenceKind?: GlobalReferenceKind;
  sinceMs?: number;
  trace?: TraceContext;
}): Promise<string[]> {
  let entries;
  try {
    entries = await input.fileSystem.listDirectory({ path: input.projectMemoryRoot });
  } catch {
    return [];
  }

  const written: string[] = [];
  for (const entry of entries.entries) {
    if (entry.kind !== "file" || !entry.name.endsWith(".md") || entry.name === "MEMORY.md") {
      continue;
    }
    if (input.sinceMs !== undefined) {
      try {
        const stat = await input.fileSystem.stat({ path: entry.path });
        if ((stat.mtimeMs ?? 0) < input.sinceMs) continue;
      } catch {
        continue;
      }
    }
    let fact;
    try {
      const read = await input.fileSystem.readTextFile({ path: entry.path });
      fact = parseGlobalFact(read.content);
    } catch {
      continue;
    }
    const types = input.types ?? ["user", "feedback"];
    if (!fact || !types.includes(fact.type)) continue;
    if (fact.type === "reference" && input.referenceKind && fact.referenceKind !== input.referenceKind) {
      continue;
    }
    await writeGlobalCandidateEvent({
      fileSystem: input.fileSystem,
      rootDir: input.candidatesRoot,
      event: {
        name: fact.name,
        description: fact.description,
        type: fact.type,
        body: fact.body,
        projectKey: input.projectKey,
        sessionId: input.sessionId,
        observedAt: input.observedAt,
        explicit: false,
        ...(fact.referenceKind ? { referenceKind: fact.referenceKind } : {}),
      },
      trace: input.trace,
    });
    written.push(fact.name);
  }
  return written;
}

export async function scanGlobalCandidateEvents(input: {
  fileSystem: FileSystemPort;
  rootDir: string;
  signal?: AbortSignal;
}): Promise<GlobalCandidateEvent[]> {
  let entries;
  try {
    entries = await input.fileSystem.listDirectory(
      { path: input.rootDir },
      { signal: input.signal },
    );
  } catch {
    return [];
  }

  const settled = await Promise.allSettled(
    entries.entries
      .filter((entry) => entry.kind === "file" && entry.name.endsWith(".md"))
      .map(async (entry) => {
        const read = await input.fileSystem.readTextFile(
          { path: entry.path },
          { signal: input.signal },
        );
        return parseGlobalCandidateEvent(read.content);
      }),
  );

  return settled
    .flatMap((result) =>
      result.status === "fulfilled" && result.value ? [result.value] : [],
    )
    .sort((left, right) => left.observedAt.localeCompare(right.observedAt));
}

function sanitizeFileSegment(value: string): string {
  const sanitized = value.replace(/[^a-zA-Z0-9_-]/gu, "-").replace(/^-+|-+$/gu, "");
  return sanitized.length > 0 ? sanitized.slice(0, 80) : "unknown";
}

function quote(value: string): string {
  return JSON.stringify(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isGlobalMemoryType(value: unknown): value is GlobalMemoryType {
  return value === "user" || value === "feedback" || value === "reference";
}

function isGlobalReferenceKind(value: unknown): value is GlobalReferenceKind {
  return value === "tool" || value === "project-resource";
}
