import { isMap, parseDocument, type YAMLMap } from "yaml";

import { memoryFileRelativePath } from "./memory-file-path.js";

const MEMORY_FRONTMATTER_PATTERN =
  /^(\uFEFF?---(?:\r\n|\n))([\s\S]*?)((?:\r\n|\n)---)(?=(?:\r\n|\n)|$)/u;

export function stampMemoryOriginSessionId(input: {
  content: string;
  filePath: string;
  memoryRoot: string | undefined;
  globalMemoryRoot?: string;
  projectKey?: string;
  sessionId: string;
  now?: Date;
}): string {
  if (!input.filePath.endsWith(".md")) return input.content;

  const isGlobal =
    input.globalMemoryRoot !== undefined &&
    memoryFileRelativePath(input.globalMemoryRoot, input.filePath) !== undefined;
  const isProject =
    input.memoryRoot !== undefined &&
    memoryFileRelativePath(input.memoryRoot, input.filePath) !== undefined;
  if (!isGlobal && !isProject) return input.content;

  const match = MEMORY_FRONTMATTER_PATTERN.exec(input.content);
  if (!match) return input.content;

  const opening = match[1]!;
  const frontmatter = match[2]!;
  const closing = match[3]!;
  const document = parseDocument(frontmatter);
  if (document.errors.length > 0) return input.content;

  try {
    if (document.get("metadata", true) === undefined) document.set("metadata", {});
    const metadata = document.get("metadata", true);
    if (!isMap(metadata)) return input.content;

    if (isGlobal) {
      stampGlobalMetadata(metadata, document, input);
    } else {
      const existingOrigin = metadata.get("originSessionId");
      if (typeof existingOrigin === "string" && existingOrigin.length > 0) return input.content;

      // 基线只在缺少 origin 时序列化 frontmatter，并在同一次写入补齐 node_type。
      metadata.delete("node_type");
      metadata.items.unshift(document.createPair("node_type", "memory"));
      metadata.set("originSessionId", input.sessionId);
    }
  } catch {
    // 非 mapping 的 metadata 不做修复；Memory 文件格式仍由 prompt 约束。
    return input.content;
  }

  const lineEnding = opening.endsWith("\r\n") ? "\r\n" : "\n";
  const stampedFrontmatter = document.toString().replace(/\n$/u, "").replace(/\n/gu, lineEnding);
  return `${opening}${stampedFrontmatter}${closing}${input.content.slice(match[0].length)}`;
}

function stampGlobalMetadata(
  metadata: YAMLMap,
  document: ReturnType<typeof parseDocument>,
  input: {
    projectKey?: string;
    sessionId: string;
    now?: Date;
  },
): void {
  const timestamp = (input.now ?? new Date()).toISOString();
  if (metadata.get("scope") === undefined) metadata.set("scope", "global");
  if (metadata.get("explicit") === undefined) metadata.set("explicit", true);
  if (metadata.get("lastVerifiedAt") === undefined) metadata.set("lastVerifiedAt", timestamp);
  if (metadata.get("modifiedAt") === undefined) metadata.set("modifiedAt", timestamp);
  if (metadata.get("originSessionId") === undefined) {
    metadata.set("originSessionId", input.sessionId);
  }
  if (metadata.get("node_type") === undefined) {
    metadata.items.unshift(document.createPair("node_type", "memory"));
  }
  const sources = metadata.get("sources");
  if (!Array.isArray(sources) || sources.length === 0) {
    metadata.set("sources", [
      {
        projectKey: input.projectKey ?? "unknown",
        sessionId: input.sessionId,
        firstSeenAt: timestamp,
        lastSeenAt: timestamp,
        evidenceCount: 1,
      },
    ]);
  }
}
