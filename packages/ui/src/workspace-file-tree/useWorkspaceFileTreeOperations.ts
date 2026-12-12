/**
 * 文件树写操作状态与执行：新建、重命名、删除、上传。
 * 唯一写入路径是 workspace-scoped fileService；写后刷新受影响目录，watcher 只作兜底。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FileWriteCapabilities } from "@raspberrycode/shared";
import { toast } from "@/components/ui/toast.js";
import { usePlatform } from "@/hooks/usePlatform.js";
import { useWorkspaceServices } from "@/hooks/useWorkspaceServices.js";
import { useRaspberryCodeIntl } from "@/i18n/IntlProvider.js";
import { logger } from "@/logger.js";
import { getPathLeaf, joinFilePath } from "@/lib/path.js";
import { useConfirmDialogStore } from "@/store/confirmDialogStore.js";
import {
  areWorkspaceFilePathsEqual,
  createCodeViewerSourceForWorkspaceFile,
  getWorkspaceFileDirectoryChildDepth,
  getWorkspaceFileParentDirectory,
  type WorkspaceFileTreeRow,
} from "@/workspace-file-tree/model.js";
import {
  classifyWorkspaceFileTreeOperationError,
  getWorkspaceFileTreeRenameInitialName,
  normalizeWorkspaceFileNameForComparison,
  validateWorkspaceFileName,
  WORKSPACE_FILE_TREE_MAX_UPLOAD_BYTES,
  type WorkspaceFileTreeInlineEdit,
  type WorkspaceFileTreeInlineEditKind,
  type WorkspaceFileTreeNameError,
} from "@/workspace-file-tree/operations.js";

const UPLOAD_READ_CHUNK_BYTES = 1024 * 1024;

interface WorkspaceFileTreeOperationFilePort {
  stat(params: { path: string }): Promise<{ type: "file" | "directory"; size?: number }>;
  readFileRange(params: { path: string; offset: number; length: number }): Promise<Uint8Array>;
  createFile(params: {
    workspacePath: string;
    path: string;
    content?: string;
  }): Promise<{ path: string }>;
  createDirectory(params: { workspacePath: string; path: string }): Promise<{ path: string }>;
  renamePath(params: { workspacePath: string; from: string; to: string }): Promise<{ path: string }>;
  deletePath(params: { workspacePath: string; path: string; recursive?: boolean }): Promise<void>;
  writeFileBytes(params: {
    workspacePath: string;
    path: string;
    data: Uint8Array;
  }): Promise<{ path: string; sizeBytes: number }>;
  getWriteCapabilities(): Promise<FileWriteCapabilities>;
}

async function readHostFileBytes(
  source: Pick<WorkspaceFileTreeOperationFilePort, "readFileRange">,
  path: string,
  sizeBytes: number,
): Promise<Uint8Array> {
  const bytes = new Uint8Array(sizeBytes);
  let offset = 0;
  while (offset < sizeBytes) {
    const length = Math.min(UPLOAD_READ_CHUNK_BYTES, sizeBytes - offset);
    const chunk = await source.readFileRange({ path, offset, length });
    if (chunk.byteLength === 0) {
      throw new Error("file_changed");
    }
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export function useWorkspaceFileTreeOperations({
  workspacePath,
  workspaceIdentity,
  workspaceRemoteSessionId,
  childrenByDirectory,
  expandedPaths,
  setExpandedPaths,
  loadDirectory,
  pruneDirectorySubtree,
  onOpenPreview,
  onRenameWorkspacePath,
  onDeleteWorkspacePath,
}: {
  workspacePath: string;
  workspaceIdentity?: string;
  workspaceRemoteSessionId?: string;
  childrenByDirectory: Map<string, { name: string }[]>;
  expandedPaths: Set<string>;
  setExpandedPaths: (updater: (current: Set<string>) => Set<string>) => void;
  loadDirectory: (
    directoryPath: string,
    childDepth: number,
    options?: { force?: boolean; silent?: boolean },
  ) => Promise<unknown>;
  pruneDirectorySubtree: (directoryPath: string) => void;
  onOpenPreview?: (source: ReturnType<typeof createCodeViewerSourceForWorkspaceFile>) => void;
  onRenameWorkspacePath?: (params: { from: string; to: string; isDirectory: boolean }) => void;
  onDeleteWorkspacePath?: (params: { path: string; isDirectory: boolean }) => void;
}) {
  const { intl } = useRaspberryCodeIntl();
  const platform = usePlatform();
  const { fileService, systemService } = useWorkspaceServices(
    workspacePath,
    workspaceRemoteSessionId,
    workspaceIdentity,
  );
  const operationFileService = fileService as unknown as WorkspaceFileTreeOperationFilePort;
  const isRemoteWorkspace = Boolean(workspaceRemoteSessionId || workspaceIdentity);
  const [capabilities, setCapabilities] = useState<FileWriteCapabilities | null>(null);
  const [hostPlatform, setHostPlatform] = useState<string | null>(null);
  const [inlineEdit, setInlineEdit] = useState<WorkspaceFileTreeInlineEdit | null>(null);
  const [inlineError, setInlineError] = useState<WorkspaceFileTreeNameError | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  pendingRef.current = pending;

  useEffect(() => {
    let cancelled = false;
    setCapabilities(null);
    void operationFileService
      .getWriteCapabilities()
      .then((next) => {
        if (!cancelled) setCapabilities(next);
      })
      .catch(() => {
        // 旧远端 Host 没有该方法时按不支持处理，隐藏写入口而不是反复报错。
        if (!cancelled) setCapabilities(null);
      });
    return () => {
      cancelled = true;
    };
  }, [operationFileService]);

  useEffect(() => {
    let cancelled = false;
    setHostPlatform(null);
    void systemService
      .info()
      .then((info) => {
        if (!cancelled) setHostPlatform(info.platform);
      })
      .catch(() => {
        if (!cancelled) setHostPlatform(null);
      });
    return () => {
      cancelled = true;
    };
  }, [systemService]);

  const nameErrorMessages = useMemo<Record<WorkspaceFileTreeNameError, string>>(
    () => ({
      empty: intl.formatMessage({ id: "workspaceFileTree.name.empty" }),
      "path-separator": intl.formatMessage({ id: "workspaceFileTree.name.pathSeparator" }),
      dot: intl.formatMessage({ id: "workspaceFileTree.name.dot" }),
      "invalid-characters": intl.formatMessage({ id: "workspaceFileTree.name.invalidCharacters" }),
      duplicate: intl.formatMessage({ id: "workspaceFileTree.name.duplicate" }),
    }),
    [intl],
  );

  const refreshDirectory = useCallback(
    async (directoryPath: string) => {
      // compact folders 的视觉 depth 与物理 depth 不同，readdir 必须使用物理层级。
      await loadDirectory(directoryPath, getWorkspaceFileDirectoryChildDepth(workspacePath, directoryPath), {
        force: true,
        silent: true,
      });
    },
    [loadDirectory, workspacePath],
  );

  const getSiblingNames = useCallback(
    (parentPath: string): Set<string> => {
      const children = childrenByDirectory.get(parentPath) ?? [];
      return new Set(
        children.map((child) =>
          normalizeWorkspaceFileNameForComparison(child.name, hostPlatform),
        ),
      );
    },
    [childrenByDirectory, hostPlatform],
  );

  const startCreate = useCallback(
    (
      kind: Extract<WorkspaceFileTreeInlineEditKind, "create-file" | "create-directory">,
      parentPath: string,
      childDepth: number,
    ) => {
      setInlineError(null);
      setInlineEdit({ kind, parentPath, depth: childDepth });
      // 输入行插在父目录行之后；父目录必须先展开并加载，否则行内输入没有落点。
      setExpandedPaths((current) => {
        if (current.has(parentPath)) return current;
        const next = new Set(current);
        next.add(parentPath);
        return next;
      });
      void loadDirectory(
        parentPath,
        getWorkspaceFileDirectoryChildDepth(workspacePath, parentPath),
      );
    },
    [loadDirectory, setExpandedPaths, workspacePath],
  );

  const startCreateFile = useCallback(
    (parentPath: string, childDepth: number) => startCreate("create-file", parentPath, childDepth),
    [startCreate],
  );

  const startCreateDirectory = useCallback(
    (parentPath: string, childDepth: number) =>
      startCreate("create-directory", parentPath, childDepth),
    [startCreate],
  );

  const startRename = useCallback((row: WorkspaceFileTreeRow) => {
    const parentPath = getWorkspaceFileParentDirectory(workspacePath, row.path) ?? workspacePath;
    const { initialName, extension } = getWorkspaceFileTreeRenameInitialName(row);
    setInlineError(null);
    setInlineEdit({
      kind: "rename",
      parentPath,
      depth: row.depth,
      targetPath: row.path,
      isDirectory: row.type === "directory",
      initialName,
      extension,
    });
  }, [workspacePath]);

  const cancelInlineEdit = useCallback(() => {
    if (pendingRef.current) return;
    setInlineEdit(null);
    setInlineError(null);
  }, []);

  const submitInlineEdit = useCallback(
    async (rawName: string) => {
      const edit = inlineEdit;
      if (!edit || pendingRef.current) {
        return;
      }
      const name = `${rawName}${edit.extension ?? ""}`.trim();
      const nameError = validateWorkspaceFileName({
        name,
        hostPlatform,
        siblingNames: getSiblingNames(edit.parentPath),
        allowName: edit.targetPath ? getPathLeaf(edit.targetPath) : undefined,
      });
      if (nameError) {
        setInlineError(nameError);
        toast(nameErrorMessages[nameError]);
        return;
      }

      setPending(true);
      setInlineError(null);
      try {
        if (edit.kind === "create-file") {
          const path = joinFilePath(edit.parentPath, name);
          await operationFileService.createFile({ workspacePath, path });
          setInlineEdit(null);
          await refreshDirectory(edit.parentPath);
          const source = createCodeViewerSourceForWorkspaceFile(path);
          // 新建文件直接进入编辑态；图片/媒体等非文本 source 保持默认预览。
          onOpenPreview?.(source.type === "file" ? { ...source, openInEditor: true } : source);
          return;
        }
        if (edit.kind === "create-directory") {
          const path = joinFilePath(edit.parentPath, name);
          await operationFileService.createDirectory({ workspacePath, path });
          setInlineEdit(null);
          await refreshDirectory(edit.parentPath);
          return;
        }

        const from = edit.targetPath;
        if (!from) {
          setInlineEdit(null);
          return;
        }
        const to = joinFilePath(edit.parentPath, name);
        if (areWorkspaceFilePathsEqual(from, to)) {
          setInlineEdit(null);
          return;
        }
        await operationFileService.renamePath({ workspacePath, from, to });
        setInlineEdit(null);
        const wasExpanded = expandedPaths.has(from);
        pruneDirectorySubtree(from);
        await refreshDirectory(edit.parentPath);
        if (wasExpanded && edit.isDirectory) {
          setExpandedPaths((current) => {
            const next = new Set(current);
            next.add(to);
            return next;
          });
          void loadDirectory(to, getWorkspaceFileDirectoryChildDepth(workspacePath, to));
        }
        onRenameWorkspacePath?.({ from, to, isDirectory: edit.isDirectory === true });
      } catch (error) {
        const kind = classifyWorkspaceFileTreeOperationError(error);
        logger.warn("[WorkspaceFileTree] 文件树写操作失败", {
          workspacePath,
          kind: edit.kind,
          error: error instanceof Error ? error.message : String(error),
        });
        if (kind === "already-exists") {
          setInlineError("duplicate");
          toast(nameErrorMessages.duplicate);
        } else {
          toast(
            intl.formatMessage({
              id:
                edit.kind === "rename"
                  ? "workspaceFileTree.renameFailed"
                  : "workspaceFileTree.createFailed",
            }),
          );
        }
      } finally {
        setPending(false);
      }
    },
    [
      expandedPaths,
      getSiblingNames,
      hostPlatform,
      inlineEdit,
      intl,
      loadDirectory,
      nameErrorMessages,
      onOpenPreview,
      onRenameWorkspacePath,
      operationFileService,
      pruneDirectorySubtree,
      refreshDirectory,
      setExpandedPaths,
      workspacePath,
    ],
  );

  const requestDelete = useCallback(
    async (row: WorkspaceFileTreeRow) => {
      const isDirectory = row.type === "directory";
      const confirmed = await useConfirmDialogStore.getState().requestConfirmation({
        title: intl.formatMessage({
          id: isDirectory
            ? "workspaceFileTree.delete.directoryTitle"
            : "workspaceFileTree.delete.fileTitle",
        }),
        description: intl.formatMessage(
          {
            id: isDirectory
              ? "workspaceFileTree.delete.directoryDescription"
              : "workspaceFileTree.delete.fileDescription",
          },
          { name: row.name },
        ),
        confirmLabel: intl.formatMessage({ id: "common.delete" }),
        cancelLabel: intl.formatMessage({ id: "common.cancel" }),
        confirmVariant: "destructive",
      });
      if (!confirmed) {
        return;
      }
      try {
        await operationFileService.deletePath({
          workspacePath,
          path: row.path,
          recursive: isDirectory,
        });
        const parentPath = getWorkspaceFileParentDirectory(workspacePath, row.path) ?? workspacePath;
        pruneDirectorySubtree(row.path);
        await refreshDirectory(parentPath);
        onDeleteWorkspacePath?.({ path: row.path, isDirectory });
      } catch (error) {
        logger.warn("[WorkspaceFileTree] 删除文件树条目失败", {
          workspacePath,
          path: row.path,
          error: error instanceof Error ? error.message : String(error),
        });
        toast(intl.formatMessage({ id: "workspaceFileTree.deleteFailed" }));
      }
    },
    [
      intl,
      onDeleteWorkspacePath,
      operationFileService,
      pruneDirectorySubtree,
      refreshDirectory,
      workspacePath,
    ],
  );

  const uploadDroppedFiles = useCallback(
    async (parentPath: string, files: File[]) => {
      if (files.length === 0) {
        return;
      }
      let uploaded = 0;
      for (const file of files) {
        if (file.size > WORKSPACE_FILE_TREE_MAX_UPLOAD_BYTES) {
          toast(intl.formatMessage({ id: "workspaceFileTree.upload.tooLarge" }, { name: file.name }));
          continue;
        }
        try {
          const data = new Uint8Array(await file.arrayBuffer());
          await operationFileService.writeFileBytes({
            workspacePath,
            path: joinFilePath(parentPath, file.name),
            data,
          });
          uploaded += 1;
        } catch (error) {
          logger.warn("[WorkspaceFileTree] 上传文件失败", {
            workspacePath,
            name: file.name,
            error: error instanceof Error ? error.message : String(error),
          });
          toast(intl.formatMessage({ id: "workspaceFileTree.upload.failed" }, { name: file.name }));
        }
      }
      if (uploaded > 0) {
        await refreshDirectory(parentPath);
      }
    },
    [intl, operationFileService, refreshDirectory, workspacePath],
  );

  const uploadFiles = useCallback(
    async (parentPath: string) => {
      if (isRemoteWorkspace) {
        // 本机文件选择器返回的是客户端路径，远端 Host 无法读取；拖拽上传走浏览器字节，不受此限制。
        toast(intl.formatMessage({ id: "workspaceFileTree.upload.remoteUnsupported" }));
        return;
      }
      if (!platform.selectFiles) {
        toast(intl.formatMessage({ id: "workspaceFileTree.upload.unsupported" }));
        return;
      }
      const selectedPaths = await platform.selectFiles();
      if (selectedPaths.length === 0) {
        return;
      }
      let uploaded = 0;
      for (const localPath of selectedPaths) {
        try {
          const stat = await operationFileService.stat({ path: localPath });
          if (stat.type !== "file") {
            continue;
          }
          const sizeBytes = stat.size ?? 0;
          if (sizeBytes > WORKSPACE_FILE_TREE_MAX_UPLOAD_BYTES) {
            toast(
              intl.formatMessage(
                { id: "workspaceFileTree.upload.tooLarge" },
                { name: getPathLeaf(localPath) },
              ),
            );
            continue;
          }
          const data = await readHostFileBytes(operationFileService, localPath, sizeBytes);
          await operationFileService.writeFileBytes({
            workspacePath,
            path: joinFilePath(parentPath, getPathLeaf(localPath)),
            data,
          });
          uploaded += 1;
        } catch (error) {
          logger.warn("[WorkspaceFileTree] 上传本机文件失败", {
            workspacePath,
            path: localPath,
            error: error instanceof Error ? error.message : String(error),
          });
          toast(
            intl.formatMessage(
              { id: "workspaceFileTree.upload.failed" },
              { name: getPathLeaf(localPath) },
            ),
          );
        }
      }
      if (uploaded > 0) {
        await refreshDirectory(parentPath);
      }
    },
    [intl, isRemoteWorkspace, operationFileService, platform, refreshDirectory, workspacePath],
  );

  return {
    capabilities,
    canCreateFile: capabilities?.createFile === true,
    canCreateDirectory: capabilities?.createDirectory === true,
    canRename: capabilities?.renamePath === true,
    canDelete: capabilities?.deletePath === true,
    canUpload: capabilities?.writeFileBytes === true,
    inlineEdit,
    inlineError: inlineError ? nameErrorMessages[inlineError] : null,
    pending,
    startCreateFile,
    startCreateDirectory,
    startRename,
    cancelInlineEdit,
    submitInlineEdit,
    requestDelete,
    uploadFiles,
    uploadDroppedFiles,
  };
}
