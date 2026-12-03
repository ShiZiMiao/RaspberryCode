import type { FileSystemPort, TraceContext } from "@raspberrycode/contracts";
import { parse as parseYaml } from "yaml";

export interface GlobalTombstone {
  name: string;
  description: string;
  deletedAt: string;
  machineId?: string;
  reason?: string;
}

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u;

export function serializeGlobalTombstone(tombstone: GlobalTombstone): string {
  return [
    "---",
    `name: ${quote(tombstone.name)}`,
    `description: ${quote(tombstone.description)}`,
    `deletedAt: ${quote(tombstone.deletedAt)}`,
    ...(tombstone.machineId ? [`machineId: ${quote(tombstone.machineId)}`] : []),
    ...(tombstone.reason ? [`reason: ${quote(tombstone.reason)}`] : []),
    "---",
    "",
  ].join("\n");
}

export function parseGlobalTombstone(content: string): GlobalTombstone | undefined {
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
  const deletedAt = stringValue(parsed.deletedAt);
  if (!name || !description || !deletedAt) return undefined;

  return {
    name,
    description,
    deletedAt,
    ...(stringValue(parsed.machineId) ? { machineId: stringValue(parsed.machineId)! } : {}),
    ...(stringValue(parsed.reason) ? { reason: stringValue(parsed.reason)! } : {}),
  };
}

export async function writeGlobalTombstone(input: {
  fileSystem: FileSystemPort;
  rootDir: string;
  tombstone: GlobalTombstone;
  trace?: TraceContext;
}): Promise<string> {
  const filePath = `${input.rootDir}/${sanitizeFileSegment(input.tombstone.name)}.md`;
  await input.fileSystem.writeTextFile({
    path: filePath,
    content: serializeGlobalTombstone(input.tombstone),
    createParents: true,
    atomic: true,
    trace: input.trace,
  });
  return filePath;
}

export async function readGlobalTombstones(input: {
  fileSystem: FileSystemPort;
  rootDir: string;
  signal?: AbortSignal;
}): Promise<GlobalTombstone[]> {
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
        return parseGlobalTombstone(read.content);
      }),
  );

  return settled.flatMap((result) =>
    result.status === "fulfilled" && result.value ? [result.value] : [],
  );
}

export function isGlobalMemoryRejected(
  tombstones: readonly GlobalTombstone[],
  name: string,
): boolean {
  return tombstones.some((tombstone) => tombstone.name === name);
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
