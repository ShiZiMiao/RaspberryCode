import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  TID_PREVIEW_PANE,
  TID_WORKSPACE_FILE_EDIT_TRIGGER,
  TID_WORKSPACE_FILE_EDITOR,
  TID_WORKSPACE_FILE_PREVIEW_TRIGGER,
  TID_WORKSPACE_FILE_SAVE_TRIGGER,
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
  openWorkspaceFileTree,
  waitForWorkspaceFileTreeRow,
} from "#e2e/helpers/workspace-file-tree";

const CASE_ROOT = join(DEFAULT_WORKSPACE, "e2e-file-editor-html");
const HTML_PATH = join(CASE_ROOT, "page.html");

describe("工作区 HTML 文件编辑态 E2E", () => {
  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
    await rm(CASE_ROOT, { recursive: true, force: true });
  });

  it("HTML 文件可进入编辑态、保存并返回预览", async function () {
    this.timeout(240000);

    await rm(CASE_ROOT, { recursive: true, force: true });
    await mkdir(CASE_ROOT, { recursive: true });
    await writeFile(HTML_PATH, "<h1>Hello</h1>", "utf-8");
    await waitForDefaultWorkspaceReady();
    await openWorkspaceFileTree(DEFAULT_WORKSPACE);
    await clickWorkspaceFileTreeRow(CASE_ROOT);
    await waitForWorkspaceFileTreeRow(HTML_PATH);
    await clickWorkspaceFileTreeRow(HTML_PATH);
    await waitForTestIdByDom(TID_PREVIEW_PANE, { timeoutMsg: "HTML 预览没有打开" });

    await clickVisibleTestId(TID_WORKSPACE_FILE_EDIT_TRIGGER, "编辑按钮不可点击");
    await waitForTestIdByDom(TID_WORKSPACE_FILE_EDITOR, { timeoutMsg: "HTML 编辑器没有打开" });
    await waitForEditorText("<h1>Hello</h1>");

    const editor = await $(`[data-testid="${TID_WORKSPACE_FILE_EDITOR}"] .cm-content`);
    await editor.waitForDisplayed();
    await editor.click();
    await browser.keys(["End", "Enter", "<p>world</p>"]);

    await clickVisibleTestId(TID_WORKSPACE_FILE_SAVE_TRIGGER, "保存按钮不可点击");
    await browser.waitUntil(
      async () => (await readFile(HTML_PATH, "utf-8")).includes("<p>world</p>"),
      { timeout: 10000, timeoutMsg: "HTML 保存后磁盘内容没有更新" },
    );

    // 返回预览：编辑器卸载，预览面板保留。
    await clickVisibleTestId(TID_WORKSPACE_FILE_PREVIEW_TRIGGER, "预览按钮不可点击");
    await waitForTestIdGone(TID_WORKSPACE_FILE_EDITOR, "返回预览后编辑器没有卸载");
    await waitForTestIdByDom(TID_PREVIEW_PANE, { timeoutMsg: "返回预览后预览面板消失了" });
  });
});

async function waitForEditorText(text: string) {
  await browser.waitUntil(
    () =>
      browser.execute(
        (editorTestId, expected) => {
          const editor = document.querySelector(`[data-testid="${editorTestId}"] .cm-content`);
          return Boolean(editor?.textContent?.includes(expected));
        },
        TID_WORKSPACE_FILE_EDITOR,
        text,
      ),
    { timeout: 10000, timeoutMsg: `编辑器内容没有包含: ${text}` },
  );
}

async function waitForTestIdGone(testId: string, timeoutMsg: string) {
  await browser.waitUntil(
    () =>
      browser.execute(
        (currentTestId) =>
          !Array.from(document.querySelectorAll<HTMLElement>("[data-testid]")).some(
            (element) => element.dataset.testid === currentTestId,
          ),
        testId,
      ),
    { timeout: 10000, timeoutMsg },
  );
}
