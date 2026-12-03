import { parse as parseYaml } from "yaml";

export const GLOBAL_MEMORY_TYPES = ["user", "feedback", "reference"] as const;
export type GlobalMemoryType = (typeof GLOBAL_MEMORY_TYPES)[number];
export type GlobalReferenceKind = "tool" | "project-resource";

export interface GlobalMemorySource {
  projectKey: string;
  sessionId: string;
  firstSeenAt: string;
  lastSeenAt: string;
  evidenceCount: number;
}

export interface GlobalMemoryFact {
  name: string;
  description: string;
  type: GlobalMemoryType;
  body: string;
  explicit: boolean;
  lastVerifiedAt: string;
  modifiedAt: string;
  sources: GlobalMemorySource[];
  referenceKind?: GlobalReferenceKind;
}

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u;

export function parseGlobalFact(content: string): GlobalMemoryFact | undefined {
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

  const modifiedAt = stringValue(metadata.modifiedAt) ?? new Date(0).toISOString();
  const lastVerifiedAt = stringValue(metadata.lastVerifiedAt) ?? modifiedAt;
  const referenceKind = isGlobalReferenceKind(metadata.referenceKind)
    ? metadata.referenceKind
    : undefined;

  return {
    name,
    description,
    type: metadata.type,
    body: normalized.slice(match[0].length).trim(),
    explicit: metadata.explicit === true,
    lastVerifiedAt,
    modifiedAt,
    sources: parseSources(metadata.sources),
    ...(referenceKind ? { referenceKind } : {}),
  };
}

export function serializeGlobalFact(fact: GlobalMemoryFact): string {
  const lines = [
    "---",
    `name: ${quote(fact.name)}`,
    `description: ${quote(fact.description)}`,
    "metadata:",
    "  node_type: memory",
    `  type: ${fact.type}`,
    "  scope: global",
    `  explicit: ${fact.explicit ? "true" : "false"}`,
    `  lastVerifiedAt: ${quote(fact.lastVerifiedAt)}`,
    `  modifiedAt: ${quote(fact.modifiedAt)}`,
    "  sources:",
    ...fact.sources.flatMap((source) => [
      `    - projectKey: ${quote(source.projectKey)}`,
      `      sessionId: ${quote(source.sessionId)}`,
      `      firstSeenAt: ${quote(source.firstSeenAt)}`,
      `      lastSeenAt: ${quote(source.lastSeenAt)}`,
      `      evidenceCount: ${source.evidenceCount}`,
    ]),
    ...(fact.referenceKind ? [`  referenceKind: ${fact.referenceKind}`] : []),
    "---",
    "",
    fact.body.trim(),
    "",
  ];
  return lines.join("\n");
}

export function deterministicGlobalKey(value: string): string {
  const key = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 64);
  return key.length > 0 ? key : "memory";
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
  return typeof value === "string" && (GLOBAL_MEMORY_TYPES as readonly string[]).includes(value);
}

function isGlobalReferenceKind(value: unknown): value is GlobalReferenceKind {
  return value === "tool" || value === "project-resource";
}

function parseSources(value: unknown): GlobalMemorySource[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!isRecord(item)) return [];
    const projectKey = stringValue(item.projectKey);
    const sessionId = stringValue(item.sessionId);
    const firstSeenAt = stringValue(item.firstSeenAt);
    const lastSeenAt = stringValue(item.lastSeenAt);
    if (!projectKey || !sessionId || !firstSeenAt || !lastSeenAt) return [];
    const evidenceCount =
      typeof item.evidenceCount === "number" && Number.isFinite(item.evidenceCount)
        ? Math.max(1, Math.floor(item.evidenceCount))
        : 1;
    return [{ projectKey, sessionId, firstSeenAt, lastSeenAt, evidenceCount }];
  });
}
