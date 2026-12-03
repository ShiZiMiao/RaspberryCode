import type {
  Memory,
  MemoryConfig,
  RaspberryCodeGlobalMemorySyncSnapshot,
} from "@raspberrycode/shared";
import {
  type GlobalMemoryFileSummary,
  type GlobalMemoryStatus,
  type GlobalMemorySummary,
  type IMemoryService,
  type ProjectMemoryFileSummary,
  type ProjectMemoryWorkspaceSummary,
} from "./memory.js";
import { lstat, mkdir, readFile, readdir, realpath, unlink, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { isMap, parse as parseYaml, parseDocument } from "yaml";
import { readProjectMemoryFileFromStableHandle } from "#src/memory/projectMemoryStableRead.js";
import { getRaspberryCodeDataRootDir } from "#src/paths.js";

const PROJECT_MEMORY_INDEX_FILE_NAME = "MEMORY.md";
const PROJECT_MEMORY_DIRECTORY_NAME = "memory";
const PROJECT_KEY_SUFFIX_PATTERN = /^(.*)-[a-f0-9]{16}$/i;

function isNotFoundError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function getProjectMemoriesRoot(): string {
  return join(getRaspberryCodeDataRootDir(), "cli", "memories", "projects");
}

function getGlobalMemoryRoot(): string {
  return join(getRaspberryCodeDataRootDir(), "cli", "memories", "global", "memory");
}

function getGlobalCandidatesRoot(): string {
  return join(getRaspberryCodeDataRootDir(), "cli", "memories", "global", "candidates");
}

function getGlobalRejectedRoot(): string {
  return join(getRaspberryCodeDataRootDir(), "cli", "memories", "global", ".rejected");
}

function parseGlobalMemoryFrontmatter(content: string): {
  type?: "user" | "feedback" | "reference";
  explicit?: boolean;
  lastVerifiedAt?: string;
} {
  const normalized = content.replace(/^\uFEFF/u, "").replace(/\r\n/gu, "\n");
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/u.exec(normalized);
  if (!match) return {};
  let parsed: unknown;
  try {
    parsed = parseYaml(match[1]!);
  } catch {
    return {};
  }
  if (!isRecord(parsed)) return {};
  const metadata = isRecord(parsed.metadata) ? parsed.metadata : undefined;
  const type = metadata?.type;
  return {
    ...(type === "user" || type === "feedback" || type === "reference" ? { type } : {}),
    ...(typeof metadata?.explicit === "boolean" ? { explicit: metadata.explicit } : {}),
    ...(typeof metadata?.lastVerifiedAt === "string"
      ? { lastVerifiedAt: metadata.lastVerifiedAt }
      : {}),
  };
}

function isGlobalMemoryStale(
  type: "user" | "feedback" | "reference",
  explicit: boolean,
  lastVerifiedAt: string,
): boolean {
  if (explicit) return false;
  const days = type === "reference" ? 90 : 180;
  const lastVerifiedAtMs = Date.parse(lastVerifiedAt);
  if (!Number.isFinite(lastVerifiedAtMs)) return true;
  return Date.now() - lastVerifiedAtMs > days * 86_400_000;
}

async function rebuildGlobalMemoryIndex(rootDir: string): Promise<void> {
  let entries;
  try {
    entries = await readdir(rootDir, { withFileTypes: true });
  } catch {
    return;
  }
  const facts: Array<{ name: string; description: string; type: string }> = [];
  for (const entry of entries) {
    if (
      !entry.isFile() ||
      entry.isSymbolicLink() ||
      !entry.name.endsWith(".md") ||
      entry.name === PROJECT_MEMORY_INDEX_FILE_NAME
    ) {
      continue;
    }
    try {
      const content = await readFile(join(rootDir, entry.name), "utf8");
      const frontmatter = parseGlobalMemoryFrontmatter(content);
      const name = /^name:\s*(.+)$/mu
        .exec(content)?.[1]
        ?.trim()
        .replace(/^["']|["']$/gu, "");
      const description = /^description:\s*(.+)$/mu
        .exec(content)?.[1]
        ?.trim()
        .replace(/^["']|["']$/gu, "");
      if (name && description) {
        facts.push({ name, description, type: frontmatter.type ?? "user" });
      }
    } catch {
      // 单个文件读取失败不影响其余索引项。
    }
  }
  const format = (fact: { name: string; description: string }) =>
    `- [${globalMemoryTitle(fact.name)}](${fact.name}.md) — ${fact.description}`;
  const userFeedback = facts
    .filter((fact) => fact.type !== "reference")
    .sort((left, right) => left.name.localeCompare(right.name, "en"))
    .map(format)
    .join("\n");
  const references = facts
    .filter((fact) => fact.type === "reference")
    .sort((left, right) => left.name.localeCompare(right.name, "en"))
    .map(format)
    .join("\n");
  const sections: string[] = [];
  if (userFeedback) sections.push("## User & Feedback", userFeedback);
  if (references) sections.push("## References", references);
  await writeFile(
    join(rootDir, PROJECT_MEMORY_INDEX_FILE_NAME),
    sections.length > 0 ? `${sections.join("\n\n")}\n` : "",
    "utf8",
  );
}

async function writeGlobalTombstone(
  rejectedRoot: string,
  fileName: string,
  description: string,
): Promise<void> {
  await mkdir(rejectedRoot, { recursive: true });
  const name = fileName.replace(/\.md$/u, "");
  await writeFile(
    join(rejectedRoot, `${name}.md`),
    [
      "---",
      `name: ${JSON.stringify(name)}`,
      `description: ${JSON.stringify(description)}`,
      `deletedAt: ${JSON.stringify(new Date().toISOString())}`,
      "---",
      "",
    ].join("\n"),
    "utf8",
  );
}

interface GlobalMemoryTombstoneFile {
  name: string;
  description: string;
  deletedAt: string;
}

function parseGlobalTombstoneContent(content: string): GlobalMemoryTombstoneFile | undefined {
  const normalized = content.replace(/^\uFEFF/u, "").replace(/\r\n/gu, "\n");
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/u.exec(normalized);
  if (!match) return undefined;
  let parsed: unknown;
  try {
    parsed = parseYaml(match[1]!);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;
  const name = typeof parsed.name === "string" ? parsed.name.trim() : "";
  const description = typeof parsed.description === "string" ? parsed.description.trim() : "";
  const deletedAt = typeof parsed.deletedAt === "string" ? parsed.deletedAt.trim() : "";
  if (!name || !description || !deletedAt) return undefined;
  return { name, description, deletedAt };
}

async function readGlobalTombstones(rejectedRoot: string): Promise<GlobalMemoryTombstoneFile[]> {
  let entries;
  try {
    entries = await readdir(rejectedRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const tombstones: GlobalMemoryTombstoneFile[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.endsWith(".md")) continue;
    try {
      const content = await readFile(join(rejectedRoot, entry.name), "utf8");
      const parsed = parseGlobalTombstoneContent(content);
      if (parsed) tombstones.push(parsed);
    } catch {
      // 单个 tombstone 读取失败不影响其余同步。
    }
  }
  return tombstones;
}

function updateGlobalMemoryVerification(content: string, now: Date): string {
  const normalized = content.replace(/\r\n/gu, "\n");
  const match = /^(---\n)([\s\S]*?)(\n---)(?=\n|$)/u.exec(normalized);
  if (!match) return content;
  const document = parseDocument(match[2]!);
  if (document.errors.length > 0) return content;
  if (document.get("metadata", true) === undefined) document.set("metadata", {});
  const metadata = document.get("metadata", true);
  if (!isMap(metadata)) return content;
  const timestamp = now.toISOString();
  metadata.set("lastVerifiedAt", timestamp);
  metadata.set("modifiedAt", timestamp);
  return `${match[1]}${document.toString().replace(/\n$/u, "")}${match[3]}${normalized.slice(match[0].length)}`;
}

function globalMemoryTitle(name: string): string {
  return name
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

async function countMarkdownFiles(rootDir: string): Promise<number> {
  try {
    const entries = await readdir(rootDir, { withFileTypes: true });
    return entries.filter(
      (entry) => entry.isFile() && !entry.isSymbolicLink() && entry.name.endsWith(".md"),
    ).length;
  } catch {
    return 0;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidPathSegment(value: string): boolean {
  return (
    value.length > 0 &&
    value !== "." &&
    value !== ".." &&
    basename(value) === value &&
    !value.includes("/") &&
    !value.includes("\\")
  );
}

function isProjectMemoryFileName(fileName: string): boolean {
  return (
    fileName === PROJECT_MEMORY_INDEX_FILE_NAME ||
    (fileName.endsWith(".md") && fileName !== PROJECT_MEMORY_INDEX_FILE_NAME)
  );
}

function resolveWorkspaceLabel(workspaceId: string): string {
  const slug = PROJECT_KEY_SUFFIX_PATTERN.exec(workspaceId)?.[1];
  return slug?.trim() || workspaceId;
}

async function isPlainDirectory(path: string): Promise<boolean> {
  try {
    const metadata = await lstat(path);
    return metadata.isDirectory() && !metadata.isSymbolicLink();
  } catch (error) {
    if (isNotFoundError(error)) {
      return false;
    }
    throw error;
  }
}

async function requirePlainDirectory(path: string): Promise<void> {
  const metadata = await lstat(path);
  if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
    throw new Error(`Project Memory directory is not a regular directory: ${path}`);
  }
}

async function requireProjectMemoriesRoot(): Promise<string> {
  const projectsRoot = getProjectMemoriesRoot();
  // 只校验 workspace 子目录时，projectsRoot symlink 会让 list/read 跟随到本地数据目录外。
  await requirePlainDirectory(projectsRoot);
  return projectsRoot;
}

async function requireExactProjectMemoryFile(
  memoryRoot: string,
  fileName: string,
): Promise<string> {
  const memoryEntries = await readdir(memoryRoot, { withFileTypes: true });
  const fileEntry = memoryEntries.find((entry) => entry.name === fileName);
  const requestedFilePath = join(memoryRoot, fileName);
  if (!fileEntry) {
    // 文件确实不存在时继续透传原始 ENOENT；只有大小写别名能命中时才拒绝读取。
    await lstat(requestedFilePath);
    throw new Error(`Project Memory file name does not match exactly: ${fileName}`);
  }
  if (!fileEntry.isFile() || fileEntry.isSymbolicLink()) {
    throw new Error(`Project Memory file is not a regular file: ${fileName}`);
  }
  return requestedFilePath;
}

async function assertContainedProjectMemoryPath(
  projectsRoot: string,
  targetPath: string,
): Promise<void> {
  const projectsRootRealPath = await realpath(projectsRoot);
  const targetRealPath = await realpath(targetPath);
  const relativePath = relative(projectsRootRealPath, targetRealPath);
  if (relativePath === ".." || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
    throw new Error(`Project Memory path is outside the local profile: ${targetPath}`);
  }
}

function compareProjectMemoryFiles(
  left: ProjectMemoryFileSummary,
  right: ProjectMemoryFileSummary,
): number {
  if (left.kind !== right.kind) {
    return left.kind === "index" ? -1 : 1;
  }
  return left.name.localeCompare(right.name, "en");
}

function resolveUserHomeDir(): string {
  const envHome = process.env.HOME?.trim() || process.env.USERPROFILE?.trim();
  return envHome && envHome.length > 0 ? envHome : homedir();
}

function getUserMemoryDir(): string {
  return join(resolveUserHomeDir(), ".claude", "memory");
}

/**
 * 获取 agent 对应的 memory 文件名
 */
function getMemoryFileName(_agentId: string): string {
  // 目前只支持 MEMORY.md，后续可以根据 agent 类型扩展
  return "MEMORY.md";
}

/**
 * 创建 Memory 服务实例
 */
export function createMemoryService(): IMemoryService {
  async function loadMemory(params: {
    workspacePath: string;
    agentId: string;
  }): Promise<{ memory: Memory | null }> {
    const { agentId } = params;

    try {
      const fileName = getMemoryFileName(agentId);
      const memoryDir = getUserMemoryDir();

      // 直接从用户级 ~/.claude/memory 目录读取
      const filePath = join(memoryDir, fileName);
      try {
        const content = await readFile(filePath, "utf-8");
        return {
          memory: {
            content: content || "",
            enabled: true,
          },
        };
      } catch {
        // 文件不存在，返回 null
        return { memory: null };
      }
    } catch (error) {
      console.error("Failed to load memory:", error);
      return { memory: null };
    }
  }

  async function saveMemory(params: {
    workspacePath: string;
    agentId: string;
    config: MemoryConfig;
  }): Promise<void> {
    const { agentId, config } = params;

    try {
      // 直接保存到用户级 ~/.claude/memory 目录
      const memoryDir = getUserMemoryDir();
      await mkdir(memoryDir, { recursive: true });

      const fileName = getMemoryFileName(agentId);
      const filePath = join(memoryDir, fileName);
      await writeFile(filePath, config.content, "utf-8");
    } catch (error) {
      console.error("Failed to save memory:", error);
      throw error;
    }
  }

  async function clearMemory(params: { workspacePath: string; agentId: string }): Promise<void> {
    const { agentId } = params;

    try {
      const fileName = getMemoryFileName(agentId);
      const memoryDir = getUserMemoryDir();
      const filePath = join(memoryDir, fileName);

      try {
        await writeFile(filePath, "", "utf-8");
      } catch {
        // 文件不存在，忽略错误
      }
    } catch (error) {
      console.error("Failed to clear memory:", error);
      throw error;
    }
  }

  async function getUserMemoryDirectory(): Promise<{ path: string }> {
    const memoryDir = getUserMemoryDir();
    try {
      await mkdir(memoryDir, { recursive: true });
    } catch {
      // 目录已存在
    }
    return { path: memoryDir };
  }

  async function listProjectMemories(): Promise<ProjectMemoryWorkspaceSummary[]> {
    let projectsRoot: string;
    let projectEntries;
    try {
      projectsRoot = await requireProjectMemoriesRoot();
      projectEntries = await readdir(projectsRoot, { withFileTypes: true });
    } catch (error) {
      if (isNotFoundError(error)) {
        return [];
      }
      throw error;
    }

    const workspaces: ProjectMemoryWorkspaceSummary[] = [];
    for (const projectEntry of projectEntries) {
      if (!projectEntry.isDirectory() || projectEntry.isSymbolicLink()) {
        continue;
      }

      const workspaceId = projectEntry.name;
      const workspaceRoot = join(projectsRoot, workspaceId);
      const memoryRoot = join(workspaceRoot, PROJECT_MEMORY_DIRECTORY_NAME);
      if (!(await isPlainDirectory(workspaceRoot)) || !(await isPlainDirectory(memoryRoot))) {
        continue;
      }

      let memoryEntries;
      try {
        memoryEntries = await readdir(memoryRoot, { withFileTypes: true });
      } catch (error) {
        // 目录检查后 Memory Agent 仍可能删除目录；catalog 快照只跳过已消失的 workspace。
        if (isNotFoundError(error)) {
          continue;
        }
        throw error;
      }
      const files: ProjectMemoryFileSummary[] = [];
      for (const memoryEntry of memoryEntries) {
        if (
          !memoryEntry.isFile() ||
          memoryEntry.isSymbolicLink() ||
          !isProjectMemoryFileName(memoryEntry.name)
        ) {
          continue;
        }

        const filePath = join(memoryRoot, memoryEntry.name);
        let fileMetadata;
        try {
          fileMetadata = await lstat(filePath);
        } catch (error) {
          // readdir 后事实文件可能被并发删除；它不再属于本次只读快照。
          if (isNotFoundError(error)) {
            continue;
          }
          throw error;
        }
        if (!fileMetadata.isFile() || fileMetadata.isSymbolicLink()) {
          continue;
        }
        files.push({
          name: memoryEntry.name,
          path: filePath,
          kind: memoryEntry.name === PROJECT_MEMORY_INDEX_FILE_NAME ? "index" : "item",
          size: fileMetadata.size,
          updatedAt: fileMetadata.mtimeMs,
        });
      }

      if (files.length === 0) {
        continue;
      }

      files.sort(compareProjectMemoryFiles);
      workspaces.push({
        id: workspaceId,
        label: resolveWorkspaceLabel(workspaceId),
        updatedAt: Math.max(...files.map((file) => file.updatedAt)),
        files,
      });
    }

    workspaces.sort(
      (left, right) => right.updatedAt - left.updatedAt || left.id.localeCompare(right.id, "en"),
    );
    return workspaces;
  }

  async function readProjectMemoryFile(params: {
    workspaceId: string;
    fileName: string;
  }): Promise<{ content: string; updatedAt: number }> {
    if (
      !isValidPathSegment(params.workspaceId) ||
      !isValidPathSegment(params.fileName) ||
      !isProjectMemoryFileName(params.fileName)
    ) {
      throw new Error("Invalid Project Memory path");
    }

    const projectsRoot = await requireProjectMemoriesRoot();
    const workspaceRoot = join(projectsRoot, params.workspaceId);
    const memoryRoot = join(workspaceRoot, PROJECT_MEMORY_DIRECTORY_NAME);
    await requirePlainDirectory(workspaceRoot);
    await requirePlainDirectory(memoryRoot);

    // Bugfix：大小写不敏感文件系统会让请求名称命中不同大小写的磁盘文件，绕过 catalog 白名单。
    const filePath = await requireExactProjectMemoryFile(memoryRoot, params.fileName);
    return readProjectMemoryFileFromStableHandle({
      fileName: params.fileName,
      filePath,
      validatePath: async () => {
        await requireProjectMemoriesRoot();
        await requirePlainDirectory(workspaceRoot);
        await requirePlainDirectory(memoryRoot);
        await requireExactProjectMemoryFile(memoryRoot, params.fileName);
        await assertContainedProjectMemoryPath(projectsRoot, filePath);
      },
    });
  }

  async function listGlobalMemories(): Promise<GlobalMemorySummary | null> {
    const rootDir = getGlobalMemoryRoot();
    let entries;
    try {
      entries = await readdir(rootDir, { withFileTypes: true });
    } catch (error) {
      if (isNotFoundError(error)) return null;
      throw error;
    }

    const files: GlobalMemoryFileSummary[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || entry.isSymbolicLink() || !isProjectMemoryFileName(entry.name)) {
        continue;
      }
      const filePath = join(rootDir, entry.name);
      let metadata;
      try {
        metadata = await lstat(filePath);
      } catch (error) {
        if (isNotFoundError(error)) continue;
        throw error;
      }
      if (!metadata.isFile() || metadata.isSymbolicLink()) continue;

      let content = "";
      try {
        content = await readFile(filePath, "utf8");
      } catch {
        // 正文读取失败仍保留文件条目；预览时会再次报错。
      }
      const frontmatter = parseGlobalMemoryFrontmatter(content);
      files.push({
        name: entry.name,
        path: filePath,
        kind: entry.name === PROJECT_MEMORY_INDEX_FILE_NAME ? "index" : "item",
        size: metadata.size,
        updatedAt: metadata.mtimeMs,
        ...(frontmatter.type ? { type: frontmatter.type } : {}),
        ...(frontmatter.explicit !== undefined ? { explicit: frontmatter.explicit } : {}),
        ...(frontmatter.lastVerifiedAt ? { lastVerifiedAt: frontmatter.lastVerifiedAt } : {}),
        ...(frontmatter.type && frontmatter.lastVerifiedAt
          ? {
              stale: isGlobalMemoryStale(
                frontmatter.type,
                frontmatter.explicit === true,
                frontmatter.lastVerifiedAt,
              ),
            }
          : {}),
      });
    }

    if (files.length === 0) return null;
    files.sort(compareProjectMemoryFiles);
    return {
      rootDir,
      updatedAt: Math.max(...files.map((file) => file.updatedAt)),
      files,
    };
  }

  async function readGlobalMemoryFile(params: {
    fileName: string;
  }): Promise<{ content: string; updatedAt: number }> {
    if (!isValidPathSegment(params.fileName) || !isProjectMemoryFileName(params.fileName)) {
      throw new Error("Invalid Global Memory path");
    }
    const rootDir = getGlobalMemoryRoot();
    await requirePlainDirectory(rootDir);
    const filePath = await requireExactProjectMemoryFile(rootDir, params.fileName);
    return readProjectMemoryFileFromStableHandle({
      fileName: params.fileName,
      filePath,
      validatePath: async () => {
        await requirePlainDirectory(rootDir);
        await requireExactProjectMemoryFile(rootDir, params.fileName);
      },
    });
  }

  async function deleteGlobalMemory(params: { fileName: string }): Promise<void> {
    if (
      !isValidPathSegment(params.fileName) ||
      !isProjectMemoryFileName(params.fileName) ||
      params.fileName === PROJECT_MEMORY_INDEX_FILE_NAME
    ) {
      throw new Error("Invalid Global Memory path");
    }
    const rootDir = getGlobalMemoryRoot();
    await requirePlainDirectory(rootDir);
    const filePath = await requireExactProjectMemoryFile(rootDir, params.fileName);
    const content = await readFile(filePath, "utf8");
    const description =
      /^description:\s*(.+)$/mu
        .exec(content)?.[1]
        ?.trim()
        .replace(/^["']|["']$/gu, "") ?? "";
    await writeGlobalTombstone(getGlobalRejectedRoot(), params.fileName, description);
    await unlink(filePath);
    await rebuildGlobalMemoryIndex(rootDir);
  }

  async function verifyGlobalMemory(params: { fileName: string }): Promise<void> {
    if (
      !isValidPathSegment(params.fileName) ||
      !isProjectMemoryFileName(params.fileName) ||
      params.fileName === PROJECT_MEMORY_INDEX_FILE_NAME
    ) {
      throw new Error("Invalid Global Memory path");
    }
    const rootDir = getGlobalMemoryRoot();
    await requirePlainDirectory(rootDir);
    const filePath = await requireExactProjectMemoryFile(rootDir, params.fileName);
    const content = await readFile(filePath, "utf8");
    await writeFile(filePath, updateGlobalMemoryVerification(content, new Date()), "utf8");
    await rebuildGlobalMemoryIndex(rootDir);
  }

  async function clearGlobalMemories(): Promise<void> {
    const rootDir = getGlobalMemoryRoot();
    let entries;
    try {
      entries = await readdir(rootDir, { withFileTypes: true });
    } catch (error) {
      if (isNotFoundError(error)) return;
      throw error;
    }
    for (const entry of entries) {
      if (
        !entry.isFile() ||
        entry.isSymbolicLink() ||
        !entry.name.endsWith(".md") ||
        entry.name === PROJECT_MEMORY_INDEX_FILE_NAME
      ) {
        continue;
      }
      const filePath = join(rootDir, entry.name);
      const content = await readFile(filePath, "utf8");
      const description =
        /^description:\s*(.+)$/mu
          .exec(content)?.[1]
          ?.trim()
          .replace(/^["']|["']$/gu, "") ?? "";
      await writeGlobalTombstone(getGlobalRejectedRoot(), entry.name, description);
      await unlink(filePath);
    }
    await rebuildGlobalMemoryIndex(rootDir);
  }

  async function getGlobalMemoryStatus(): Promise<GlobalMemoryStatus> {
    const rootDir = getGlobalMemoryRoot();
    const summary = await listGlobalMemories();
    return {
      enabled: true,
      rootDir,
      count: summary?.files.filter((file) => file.kind === "item").length ?? 0,
      staleCount: summary?.files.filter((file) => file.kind === "item" && file.stale).length ?? 0,
      candidateCount: await countMarkdownFiles(getGlobalCandidatesRoot()),
      rejectedCount: await countMarkdownFiles(getGlobalRejectedRoot()),
    };
  }

  async function buildGlobalMemorySyncSnapshot(params: {
    machineId: string;
  }): Promise<RaspberryCodeGlobalMemorySyncSnapshot> {
    const rootDir = getGlobalMemoryRoot();
    const facts: RaspberryCodeGlobalMemorySyncSnapshot["facts"] = [];
    let entries: import("node:fs").Dirent[] = [];
    try {
      entries = await readdir(rootDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (
        !entry.isFile() ||
        entry.isSymbolicLink() ||
        !entry.name.endsWith(".md") ||
        entry.name === PROJECT_MEMORY_INDEX_FILE_NAME
      ) {
        continue;
      }
      try {
        const content = await readFile(join(rootDir, entry.name), "utf8");
        const frontmatter = parseGlobalMemoryFrontmatter(content);
        // 只同步 user + feedback；reference 留在本机。
        if (frontmatter.type === "reference") continue;
        facts.push({
          name: entry.name.replace(/\.md$/u, ""),
          content,
          hash: createHash("sha256").update(content).digest("hex"),
        });
      } catch {
        // 单个事实读取失败不阻断其余快照。
      }
    }
    return {
      version: 1,
      machineId: params.machineId,
      facts,
      tombstones: await readGlobalTombstones(getGlobalRejectedRoot()),
    };
  }

  async function applyGlobalMemorySyncSnapshot(
    snapshot: RaspberryCodeGlobalMemorySyncSnapshot,
  ): Promise<void> {
    const rootDir = getGlobalMemoryRoot();
    await mkdir(rootDir, { recursive: true });
    for (const fact of snapshot.facts) {
      if (!isValidPathSegment(fact.name) || !isProjectMemoryFileName(`${fact.name}.md`)) continue;
      const frontmatter = parseGlobalMemoryFrontmatter(fact.content);
      // 只接受 user + feedback；reference 不参与远程同步。
      if (frontmatter.type === "reference") continue;
      const filePath = join(rootDir, `${fact.name}.md`);
      let localContent: string | undefined;
      try {
        localContent = await readFile(filePath, "utf8");
      } catch {
        localContent = undefined;
      }
      if (localContent) {
        const local = parseGlobalMemoryFrontmatter(localContent);
        // 本机是 source of truth：本地已存在时保留本地；仅当远端显式且本地非显式时采用远端。
        if (!(frontmatter.explicit === true && local.explicit !== true)) continue;
      }
      await writeFile(filePath, fact.content, "utf8");
    }
    await rebuildGlobalMemoryIndex(rootDir);
  }

  return {
    loadMemory,
    saveMemory,
    clearMemory,
    getUserMemoryDirectory,
    listProjectMemories,
    readProjectMemoryFile,
    listGlobalMemories,
    readGlobalMemoryFile,
    deleteGlobalMemory,
    verifyGlobalMemory,
    clearGlobalMemories,
    getGlobalMemoryStatus,
    buildGlobalMemorySyncSnapshot,
    applyGlobalMemorySyncSnapshot,
  };
}
