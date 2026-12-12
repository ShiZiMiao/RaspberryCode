import type { IPlatformService, SaveFileResult } from "@raspberrycode/shared";
import { getPathLeaf } from "@/lib/path.js";
import type { WorkspaceFileEditorSource } from "./contract.js";

/** 冲突时把当前草稿另存为副本；不读取磁盘原文件，避免保存旧内容。 */
export async function saveWorkspaceFileEditorDraftAs(
  platform: Pick<IPlatformService, "saveFile">,
  source: WorkspaceFileEditorSource,
  content: string,
): Promise<SaveFileResult> {
  const save = platform.saveFile;
  if (!save) {
    throw new Error("save_unavailable");
  }
  const data = new TextEncoder().encode(content).buffer;
  return save({
    data,
    suggestedName: getPathLeaf(source.path) || source.title || "download",
  });
}
