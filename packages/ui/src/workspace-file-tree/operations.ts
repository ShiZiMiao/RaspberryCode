/**
 * 文件树写操作的纯函数与类型：名称校验、扩展名拆分、错误归类。
 * 服务调用与 UI 状态在 useWorkspaceFileTreeOperations 中，这里保持无副作用便于复用。
 */
import { getPathLeaf } from "@/lib/path.js";

/** 与 Host writeFileBytes 上限保持一致；超过时 UI 先拒绝，避免整段字节走 RPC。 */
export const WORKSPACE_FILE_TREE_MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export type { WorkspaceFileTreeInlineEdit, WorkspaceFileTreeInlineEditKind } from "@/workspace-file-tree/model.js";

export type WorkspaceFileTreeNameError =
  | "empty"
  | "path-separator"
  | "dot"
  | "invalid-characters"
  | "duplicate";

export type WorkspaceFileTreeOperationError =
  | "already-exists"
  | "not-found"
  | "permission"
  | "too-large"
  | "invalid-name"
  | "unknown";

const WINDOWS_INVALID_NAME_CHARS = '<>:"|?*';

function hasWindowsInvalidNameCharacters(name: string): boolean {
  for (const char of name) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || WINDOWS_INVALID_NAME_CHARS.includes(char)) {
      return true;
    }
  }
  return false;
}

/** 目录名整体作为基础名；文件名按最后一个点拆出固定扩展名。 */
function splitWorkspaceFileName(name: string): { baseName: string; extension: string } {
  const lastDot = name.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === name.length - 1) {
    return { baseName: name, extension: "" };
  }
  return { baseName: name.slice(0, lastDot), extension: name.slice(lastDot) };
}

function isCaseInsensitiveWorkspaceFileSystem(hostPlatform: string | null): boolean {
  return hostPlatform === "win32" || hostPlatform === "darwin";
}

export function normalizeWorkspaceFileNameForComparison(
  name: string,
  hostPlatform: string | null,
): string {
  return isCaseInsensitiveWorkspaceFileSystem(hostPlatform) ? name.toLocaleLowerCase() : name;
}

/**
 * 名称校验只覆盖跨平台确定非法的规则；Windows 非法字符按 Host 平台追加。
 * 其他平台的文件系统错误由服务返回后归类，不在 UI 猜测。
 */
export function validateWorkspaceFileName(params: {
  name: string;
  hostPlatform: string | null;
  siblingNames: ReadonlySet<string>;
  /** 重命名时允许保持原名，不视为重复。 */
  allowName?: string;
}): WorkspaceFileTreeNameError | null {
  const name = params.name.trim();
  if (!name) {
    return "empty";
  }
  if (name === "." || name === "..") {
    return "dot";
  }
  if (/[\\/]/.test(name)) {
    return "path-separator";
  }
  if (params.hostPlatform === "win32" && hasWindowsInvalidNameCharacters(name)) {
    return "invalid-characters";
  }
  const normalizedName = normalizeWorkspaceFileNameForComparison(name, params.hostPlatform);
  const normalizedAllowedName = params.allowName
    ? normalizeWorkspaceFileNameForComparison(params.allowName, params.hostPlatform)
    : null;
  if (normalizedName !== normalizedAllowedName && params.siblingNames.has(normalizedName)) {
    return "duplicate";
  }
  return null;
}

export function classifyWorkspaceFileTreeOperationError(
  error: unknown,
): WorkspaceFileTreeOperationError {
  const message = error instanceof Error ? error.message : String(error);
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : "";
  if (code === "EEXIST" || /already exists/i.test(message)) {
    return "already-exists";
  }
  if (code === "ENOENT" || /not found|no such file/i.test(message)) {
    return "not-found";
  }
  if (code === "EACCES" || code === "EPERM" || code === "EBUSY" || /permission/i.test(message)) {
    return "permission";
  }
  if (/too large/i.test(message)) {
    return "too-large";
  }
  if (code === "EINVAL" || /invalid/i.test(message)) {
    return "invalid-name";
  }
  return "unknown";
}

/** 重命名/删除后把已打开 tab 的路径映射到新位置；目录按子树前缀映射。 */
export function getWorkspaceFileTreeRenameInitialName(row: {
  path: string;
  type: "file" | "directory";
}): { initialName: string; extension: string } {
  const leafName = getPathLeaf(row.path);
  if (row.type === "directory") {
    return { initialName: leafName, extension: "" };
  }
  const { baseName, extension } = splitWorkspaceFileName(leafName);
  return { initialName: baseName, extension };
}
