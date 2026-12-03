import { createFileSystemError, type FileSystemPort } from "@raspberrycode/contracts";

// Modified for RaspberryCode: Windows 下 path.join 生成反斜杠路径，与模板拼接的正斜杠键
// 字符串不相等，内存文件系统按字符串查找会把存在文件误判为缺失（Memory 索引被渲染成空）。
// 键统一归一化为正斜杠，读取侧再兜底模糊匹配；测试直读 files 时也用同一归一化键。
export const canonicalPathKey = (value: string): string => value.replaceAll("\\", "/");

export class MemoryFileSystem implements FileSystemPort {
  readonly createdDirectories = new Set<string>();
  readonly readRequests: Array<{ maxBytes?: number; path: string }> = [];
  readonly searchFileRequests: Array<{ maxResults?: number; path: string; pattern: string }> = [];

  constructor(
    readonly files: Record<string, string>,
    private readonly fileMtimes: Readonly<Record<string, number>> = {},
  ) {
    for (const key of Object.keys(files)) {
      const normalized = canonicalPathKey(key);
      if (normalized !== key) {
        files[normalized] = files[key];
        delete files[key];
      }
    }
  }

  private resolveKey(path: string): string {
    if (this.files[path] !== undefined) return path;
    const normalized = canonicalPathKey(path);
    return Object.keys(this.files).find((key) => canonicalPathKey(key) === normalized) ?? path;
  }

  async createDirectory(request: { path: string }) {
    this.createdDirectories.add(canonicalPathKey(request.path));
    return { path: request.path };
  }

  async stat(request: { path: string }) {
    if (this.createdDirectories.has(canonicalPathKey(request.path))) {
      return { kind: "directory" as const, path: request.path, sizeBytes: 0 };
    }
    const key = this.resolveKey(request.path);
    const content = this.files[key];
    if (content === undefined) throw missingFile(request.path);
    return {
      kind: "file" as const,
      path: request.path,
      sizeBytes: Buffer.byteLength(content),
      mtimeMs: this.fileMtimes[key],
    };
  }

  async readTextFile(request: { path: string; encoding?: BufferEncoding; maxBytes?: number }) {
    this.readRequests.push({ maxBytes: request.maxBytes, path: request.path });
    const content = this.files[this.resolveKey(request.path)];
    if (content === undefined) throw missingFile(request.path);
    const sizeBytes = Buffer.byteLength(content, "utf8");
    const maxBytes = request.maxBytes ?? sizeBytes;
    const truncated = sizeBytes > maxBytes;
    const returned = truncated ? content.slice(0, maxBytes) : content;
    return {
      bytesRead: Buffer.byteLength(returned, "utf8"),
      content: returned,
      encoding: request.encoding ?? "utf8",
      path: request.path,
      sizeBytes,
      truncated,
    };
  }

  async readBinaryFile(request: { path: string; maxBytes?: number }) {
    this.readRequests.push({ maxBytes: request.maxBytes, path: request.path });
    const content = this.files[this.resolveKey(request.path)];
    if (content === undefined) throw missingFile(request.path);
    const buffer = Buffer.from(content, "utf8");
    if (request.maxBytes !== undefined && buffer.byteLength > request.maxBytes) {
      throw createFileSystemError({
        code: "too_large",
        path: request.path,
        message: `File content (${buffer.byteLength}B) exceeds maximum allowed size (${request.maxBytes}B).`,
      });
    }
    return {
      bytesRead: buffer.byteLength,
      content: buffer,
      path: request.path,
      sizeBytes: buffer.byteLength,
    };
  }

  async readTextFileRange(request: {
    path: string;
    encoding?: BufferEncoding;
    offsetLine?: number;
    limitLines?: number;
    maxBytes?: number;
  }) {
    this.readRequests.push({ maxBytes: request.maxBytes, path: request.path });
    const content = this.files[this.resolveKey(request.path)];
    if (content === undefined) throw missingFile(request.path);
    const sizeBytes = Buffer.byteLength(content, "utf8");
    if (request.maxBytes !== undefined && sizeBytes > request.maxBytes) {
      throw createFileSystemError({
        code: "too_large",
        path: request.path,
        message: `File content (${sizeBytes}B) exceeds maximum allowed size (${request.maxBytes}B). Use offset and limit parameters to read specific portions of the file, or search for specific content instead of reading the whole file.`,
      });
    }
    const lines = content.length === 0 ? [] : content.split(/\r?\n/);
    const offsetLine = Math.max(0, Math.trunc(request.offsetLine ?? 0));
    const limitLines =
      request.limitLines === undefined ? undefined : Math.max(0, Math.trunc(request.limitLines));
    const selected =
      limitLines === undefined
        ? lines.slice(offsetLine)
        : lines.slice(offsetLine, offsetLine + limitLines);
    return {
      bytesRead: sizeBytes,
      content: selected.join("\n"),
      encoding: request.encoding ?? "utf8",
      lineCount: selected.length,
      path: request.path,
      sizeBytes,
      startLine: offsetLine + 1,
      totalLines: lines.length,
      truncated: false,
    };
  }

  async writeTextFile(request: { content: string; path: string }) {
    this.files[canonicalPathKey(request.path)] = request.content;
    return { bytesWritten: Buffer.byteLength(request.content, "utf8"), path: request.path };
  }

  async removeFile(request: { missingOk?: boolean; path: string }) {
    const key = this.resolveKey(request.path);
    const existed = this.files[key] !== undefined;
    if (!existed && request.missingOk !== true) throw missingFile(request.path);
    delete this.files[key];
    return { path: request.path, removed: existed };
  }

  async listDirectory(request: { path: string }) {
    // Windows 下 path.join 生成反斜杠；文件键已归一化为正斜杠，目录前缀也必须归一化。
    const prefix = `${canonicalPathKey(request.path).replace(/\/+$/, "")}/`;
    const seen = new Set<string>();
    const entries = Object.keys(this.files).flatMap((path) => {
      if (!path.startsWith(prefix)) return [];
      const rest = path.slice(prefix.length);
      const [name] = rest.split("/");
      if (!name || seen.has(name)) return [];
      seen.add(name);
      const isDirectory = rest.includes("/");
      return [
        {
          kind: isDirectory ? ("directory" as const) : ("file" as const),
          name,
          path: `${prefix}${name}`,
        },
      ];
    });
    return {
      durationMs: 0,
      entries,
      numEntries: entries.length,
      path: request.path,
    };
  }

  async searchFiles(request: { maxResults?: number; path: string; pattern: string }) {
    this.searchFileRequests.push({
      maxResults: request.maxResults,
      path: request.path,
      pattern: request.pattern,
    });
    const prefix = `${canonicalPathKey(request.path).replace(/\/+$/, "")}/`;
    const files = Object.keys(this.files)
      .filter((path) => path.startsWith(prefix))
      .filter((path) => !path.slice(prefix.length).includes("/"))
      .filter((path) => (request.pattern === "*.md" ? path.endsWith(".md") : true))
      .slice(0, request.maxResults);
    return {
      durationMs: 0,
      files,
      numFiles: files.length,
      path: request.path,
      pattern: request.pattern,
      truncated: false,
    };
  }

  async searchText(request: {
    outputMode?: "content" | "files_with_matches" | "count";
    path: string;
    pattern: string;
  }) {
    return {
      durationMs: 0,
      entries: [],
      files: [],
      mode: request.outputMode ?? "files_with_matches",
      numMatches: 0,
      path: request.path,
      pattern: request.pattern,
      truncated: false,
    };
  }
}

function missingFile(path: string): Error {
  return createFileSystemError({ code: "not_found", message: `missing: ${path}`, path });
}
