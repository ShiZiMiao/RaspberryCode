import type { EditorInfo, OpenInEditorRemoteTarget } from "@raspberrycode/shared";
import type { IDisposable } from "@raspberrycode/rpc";
import type { CodeViewerSource } from "@/lib/codeViewer.js";
import type { WorkspaceFileGitStatus, WorkspaceFileTreeRow } from "@/workspace-file-tree/model.js";

export interface WorkspaceFileTreeProps {
  workspacePath: string;
  workspaceName?: string;
  workspaceIdentity?: string;
  workspaceRemoteSessionId?: string;
  revealPath?: string;
  temporaryExternalDirectory?: boolean;
  canOpenLocalFileManager?: boolean;
  activePreviewPath?: string | null;
  onClose?: () => void;
  onOpenBrowserUrl?: (url: string) => void;
  onOpenPreview?: (source: CodeViewerSource) => void;
  /** 重命名成功后同步已打开 tab 的路径与标题。 */
  onRenameWorkspacePath?: (params: { from: string; to: string; isDirectory: boolean }) => void;
  /** 删除成功后关闭对应 tab。 */
  onDeleteWorkspacePath?: (params: { path: string; isDirectory: boolean }) => void;
}

export interface WorkspaceFileTreeWatcherRegistration {
  id: string;
  subscription: IDisposable;
  unwatch: () => Promise<void>;
}

export interface WorkspaceFileTreeStickyFolderItem {
  row: WorkspaceFileTreeRow;
  index: number;
}

export interface WorkspaceFileTreeOperationLabels {
  newFile: string;
  newFolder: string;
  rename: string;
  delete: string;
  upload: string;
  createFailed: string;
  renameFailed: string;
  deleteFailed: string;
  uploadFailed: string;
  uploadTooLarge: string;
  uploadUnsupported: string;
  uploadRemoteUnsupported: string;
  deleteFileTitle: string;
  deleteFileDescription: string;
  deleteDirectoryTitle: string;
  deleteDirectoryDescription: string;
}

/** 文件树写操作入口；能力为 false 时对应菜单项隐藏。 */
export interface WorkspaceFileTreeOperations {
  canCreateFile: boolean;
  canCreateDirectory: boolean;
  canRename: boolean;
  canDelete: boolean;
  canUpload: boolean;
  onStartCreateFile: (parentPath: string, childDepth: number) => void;
  onStartCreateDirectory: (parentPath: string, childDepth: number) => void;
  onStartRename: (row: WorkspaceFileTreeRow) => void;
  onRequestDelete: (row: WorkspaceFileTreeRow) => void;
  onUpload: (parentPath: string) => void;
  onDropFiles: (parentPath: string, files: File[]) => void;
}

export interface WorkspaceFileTreeContextMenuLabels {
  addToChat: string;
  copyAbsolutePath: string;
  copyRelativePath: string;
  open: string;
  openInBrowser: string;
  openFailed: string;
  openWith: string;
  reveal: string;
  operations: WorkspaceFileTreeOperationLabels;
}

export interface WorkspaceFileTreeEditorState {
  workspaceRemoteSessionId?: string;
  canOpenLocalFileManager: boolean;
  installedEditors: EditorInfo[];
  isRemoteWorkspaceFileTree: boolean;
  remoteTarget?: OpenInEditorRemoteTarget;
  /** 用户偏好：单击本地 .html 文件时进内置浏览器，而不是源码预览 */
  htmlClickOpensBrowser?: boolean;
}

export type WorkspaceFileGitStatusLabels = Record<WorkspaceFileGitStatus, string>;
