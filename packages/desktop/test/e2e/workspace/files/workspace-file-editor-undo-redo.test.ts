import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  TID_PREVIEW_PANE,
  TID_WORKSPACE_FILE_EDIT_TRIGGER,
  TID_WORKSPACE_FILE_EDITOR,
} from "@raspberrycode/shared/test-ids";
import {
  DEFAULT_WORKSPACE,
  clearAppData,
  waitForDefaultWorkspaceReady,
  waitForTestIdByDom,
} from "#e2e/helpers/desktop-app";
import {
  clickVisibleTestId,
  clickWorkspaceFileTreeRow,
  ensureSidePaneExpanded,
  openWorkspaceFileTree,
  waitForWorkspaceFileTreeRow,
} from "#e2e/helpers/workspace-file-tree";

const CASE_ROOT = join(DEFAULT_WORKSPACE, "e2e-file-editor-undo");
const NOTE_PATH = join(CASE_ROOT, "note.txt");
const UNDO_KEYS = process.platform === "darwin" ? ["Meta", "z"] : ["Control", "z"];
const REDO_KEYS = process.platform === "darwin" ? ["Meta", "Shift", "z"] : ["Control", "y"];

describe("工作区文件编辑撤销重做 E2E", () => {
  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
    await rm(CASE_ROOT, { recursive: true, force: true });
  });

  it("撤销输入后可以重做", async function () {
    this.timeout(240000);

    await rm(CASE_ROOT, { recursive: true, force: true });
    await mkdir(CASE_ROOT, { recursive: true });
    await writeFile(NOTE_PATH, "hello", "utf-8");
    await waitForDefaultWorkspaceReady();
    await openWorkspaceFileTree(DEFAULT_WORKSPACE);
    await clickWorkspaceFileTreeRow(CASE_ROOT);
    await waitForWorkspaceFileTreeRow(NOTE_PATH);
    await clickWorkspaceFileTreeRow(NOTE_PATH);
    await waitForTestIdByDom(TID_PREVIEW_PANE, { timeoutMsg: "文件预览没有打开" });

    // E2E 没有 agent runtime，后台任务刷新会周期性收起侧栏并卸载编辑器；
    // 撤销历史只存在于当前编辑器实例，因此整段键盘序列必须连续完成，失败时重开重试。
    let verified = false;
    for (let attempt = 0; attempt < 3 && !verified; attempt += 1) {
      // 每次重试用独立标记，避免上一次残留的草稿干扰断言。
      const marker = `undo-me-${attempt}`;
      await ensureSidePaneExpanded();
      const editorMounted = await browser.execute(
        (editorTestId) =>
          Boolean(document.querySelector(`[data-testid="${editorTestId}"] .cm-content`)),
        TID_WORKSPACE_FILE_EDITOR,
      );
      if (!editorMounted) {
        await clickVisibleTestId(TID_WORKSPACE_FILE_EDIT_TRIGGER, "编辑按钮不可点击");
        await waitForTestIdByDom(TID_WORKSPACE_FILE_EDITOR, { timeoutMsg: "编辑器没有打开" });
      }
      const editor = await $(`[data-testid="${TID_WORKSPACE_FILE_EDITOR}"] .cm-content`);
      await editor.waitForDisplayed();
      await editor.click();
      await browser.keys(["End", "Enter", marker]);
      await browser.keys(UNDO_KEYS);
      if (!(await editorTextMatches((text) => !text.includes(marker)))) {
        continue;
      }
      // CodeMirror historyKeymap：macOS 重做是 Cmd+Shift+Z，其他平台是 Ctrl+Y。
      await browser.keys(REDO_KEYS);
      verified = await editorTextMatches((text) => text.includes(marker));
    }
    if (!verified) {
      throw new Error("撤销重做没有生效");
    }
  });
});

async function readEditorText(): Promise<string | null> {
  return (await browser.execute((editorTestId) => {
    const editor = document.querySelector(`[data-testid="${editorTestId}"] .cm-content`);
    return editor ? (editor.textContent ?? "") : null;
  }, TID_WORKSPACE_FILE_EDITOR)) as string | null;
}

async function editorTextMatches(predicate: (text: string) => boolean) {
  const text = await readEditorText();
  return text !== null && predicate(text);
}
