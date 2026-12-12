/**
 * workspace-file-editor 标准调用示例：agent 靠模仿写代码，这里放的就是该模仿的那份。
 */
import type { WorkspaceFileEditorFilePort, WorkspaceFileEditorSource } from "./contract.js";

export async function exampleWorkspaceFileEditor(
  fileService: WorkspaceFileEditorFilePort,
  source: WorkspaceFileEditorSource,
): Promise<void> {
  const opened = await fileService.readTextFileFull({ path: source.path });
  if (opened.isBinary) {
    return;
  }

  const result = await fileService.writeTextFile({
    workspacePath: source.workspacePath,
    path: source.path,
    content: `${opened.content}\n`,
    expectedRevision: opened.revision,
  });
  if (result.conflict) {
    // 冲突时保留草稿，由 UI 提示刷新/另存为/取消；不要重试覆盖。
    return;
  }
}
