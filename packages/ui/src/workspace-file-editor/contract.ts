/**
 * workspace-file-editor 对外契约：调用方要想正确调用就必须知道的一切都写在这里；其余对外不可见。
 * 每个方法注释写清：前置/后置条件、幂等性、发出哪些事件、是否等待持久化。
 */
import type { FileRevision, FileTextSlice, FileWriteCapabilities } from "@raspberrycode/shared";

export interface WorkspaceFileEditorSource {
  path: string;
  title: string;
  workspacePath: string;
  workspaceIdentity?: string;
  workspaceRemoteSessionId?: string;
}

/** 编辑器只依赖文件读写端口，不直接依赖 Host service 实现。 */
export interface WorkspaceFileEditorFilePort {
  readTextFileFull(params: {
    path: string;
    maxBytes?: number;
  }): Promise<FileTextSlice & { revision: FileRevision }>;
  writeTextFile(params: {
    workspacePath: string;
    path: string;
    content: string;
    expectedRevision?: FileRevision;
    createParents?: boolean;
    lineEndings?: "auto" | "lf" | "crlf";
  }): Promise<{
    path: string;
    revision: FileRevision;
    written: boolean;
    conflict?: boolean;
  }>;
  getWriteCapabilities(): Promise<FileWriteCapabilities>;
}

export interface WorkspaceFileEditorWatcherEvent {
  dirPath: string;
  changedPath?: string;
}

export interface WorkspaceFileEditorWatcherSubscription {
  dispose(): void;
}

/** 编辑器只依赖文件监听端口，不直接依赖 Host service 实现。 */
export interface WorkspaceFileEditorWatcherPort {
  watch(params: { path: string; recursive?: boolean }): Promise<{ id: string }>;
  unwatch(params: { id: string }): Promise<void>;
  onDynamicChange(
    id: string,
  ): (
    listener: (event: WorkspaceFileEditorWatcherEvent) => void,
  ) => WorkspaceFileEditorWatcherSubscription;
}

export type WorkspaceFileEditorReadOnlyReason =
  | "binary"
  | "too-large"
  | "remote-unsupported"
  | "mobile"
  | "occupied"
  | "encoding"
  | "read-only-fs";

export interface WorkspaceFileEditorOpenResult {
  content: string;
  revision: FileRevision;
  readOnly: boolean;
  readOnlyReason?: WorkspaceFileEditorReadOnlyReason;
}

export interface WorkspaceFileEditorSaveRequest {
  content: string;
  expectedRevision?: FileRevision;
}

export interface WorkspaceFileEditorSaveResult {
  written: boolean;
  conflict?: boolean;
  revision?: FileRevision;
}

export interface WorkspaceFileEditorSelection {
  text: string;
  /** 从 1 开始的行号。 */
  startLine: number;
  endLine: number;
}

export interface WorkspaceFileEditorProps {
  source: WorkspaceFileEditorSource;
  initialContent: string;
  revision: FileRevision;
  readOnly?: boolean;
  readOnlyReason?: WorkspaceFileEditorReadOnlyReason;
  onChange?: (dirty: boolean) => void;
  onSaveRequested?: () => void;
  onSaveResult?: (result: WorkspaceFileEditorSaveResult) => void;
  onRequestClose?: () => void;
  /** 选区「AI 编辑」提交：把选区上下文和用户指令交给现有对话链路。 */
  onAiEditRequested?: (selection: WorkspaceFileEditorSelection, instruction: string) => void;
}

export interface WorkspaceFileEditorHandle {
  focus(): void;
  getContent(): string;
  setContent(content: string): void;
  isDirty(): boolean;
  /** 打开 CodeMirror 内置搜索面板；编辑器未挂载（如 Markdown 可视化模式）时无操作。 */
  openSearch(): void;
}
