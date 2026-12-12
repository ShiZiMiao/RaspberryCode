import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  TID_PREVIEW_PANE,
  TID_WORKSPACE_FILE_CONFLICT_CANCEL,
  TID_WORKSPACE_FILE_CONFLICT_DIALOG,
  TID_WORKSPACE_FILE_CONFLICT_RELOAD,
  TID_WORKSPACE_FILE_EDIT_TRIGGER,
  TID_WORKSPACE_FILE_EDITOR,
  TID_WORKSPACE_FILE_EXTERNAL_CHANGE_BANNER,
  TID_WORKSPACE_FILE_EXTERNAL_CHANGE_KEEP,
  TID_WORKSPACE_FILE_EXTERNAL_CHANGE_RELOAD,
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

const CASE_ROOT = join(DEFAULT_WORKSPACE, "e2e-file-editor-conflict");
const NOTE_PATH = join(CASE_ROOT, "note.txt");

describe("工作区文件编辑外部修改与冲突 E2E", () => {
  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
    await rm(CASE_ROOT, { recursive: true, force: true });
  });

  it("外部修改横幅支持保留草稿与重新加载", async function () {
    this.timeout(240000);

    await prepareCase();
    await openNoteEditor();
    await appendToEditor("draft");

    // 外部写入：脏状态下只提示，不覆盖草稿。
    await writeFile(NOTE_PATH, "external", "utf-8");
    await waitForTestIdByDom(TID_WORKSPACE_FILE_EXTERNAL_CHANGE_BANNER, {
      timeoutMsg: "外部修改没有出现横幅",
    });
    await clickVisibleTestId(TID_WORKSPACE_FILE_EXTERNAL_CHANGE_KEEP, "保留草稿按钮不可点击");
    await waitForTestIdGone(TID_WORKSPACE_FILE_EXTERNAL_CHANGE_BANNER, "保留草稿后横幅没有关闭");
    await waitForEditorText("draft");

    // 再次外部写入后选择重新加载：草稿被磁盘内容替换。
    await writeFile(NOTE_PATH, "external-2", "utf-8");
    await waitForTestIdByDom(TID_WORKSPACE_FILE_EXTERNAL_CHANGE_BANNER, {
      timeoutMsg: "第二次外部修改没有出现横幅",
    });
    await clickVisibleTestId(TID_WORKSPACE_FILE_EXTERNAL_CHANGE_RELOAD, "重新加载按钮不可点击");
    await waitForTestIdGone(TID_WORKSPACE_FILE_EXTERNAL_CHANGE_BANNER, "重新加载后横幅没有关闭");
    await waitForEditorText("external-2");
    await waitForEditorTextGone("draft");
  });

  it("保存冲突弹窗支持取消与重新加载", async function () {
    this.timeout(240000);

    await prepareCase();
    await openNoteEditor();
    await appendToEditor("draft");

    // 外部写入后保留草稿，revision 保持旧值，保存时触发冲突。
    await writeFile(NOTE_PATH, "external", "utf-8");
    await waitForTestIdByDom(TID_WORKSPACE_FILE_EXTERNAL_CHANGE_BANNER, {
      timeoutMsg: "外部修改没有出现横幅",
    });
    await clickVisibleTestId(TID_WORKSPACE_FILE_EXTERNAL_CHANGE_KEEP, "保留草稿按钮不可点击");
    await waitForTestIdGone(TID_WORKSPACE_FILE_EXTERNAL_CHANGE_BANNER, "保留草稿后横幅没有关闭");

    // 上一个用例留下的 tab 仍挂着自己的保存按钮；只点当前可见的那个。
    await clickVisibleTestId(TID_WORKSPACE_FILE_SAVE_TRIGGER, "保存按钮不可点击");
    await waitForTestIdByDom(TID_WORKSPACE_FILE_CONFLICT_DIALOG, {
      timeoutMsg: "保存冲突没有出现弹窗",
    });

    // 取消：弹窗关闭，草稿保留，磁盘不变。
    await clickVisibleTestId(TID_WORKSPACE_FILE_CONFLICT_CANCEL, "冲突弹窗取消按钮不可点击");
    await waitForTestIdGone(TID_WORKSPACE_FILE_CONFLICT_DIALOG, "取消后冲突弹窗没有关闭");
    await waitForEditorText("draft");
    if ((await readFile(NOTE_PATH, "utf-8")) !== "external") {
      throw new Error("取消冲突后磁盘内容被改写");
    }

    // 重新加载：草稿被磁盘内容替换。
    await clickVisibleTestId(TID_WORKSPACE_FILE_SAVE_TRIGGER, "保存按钮不可点击");
    await waitForTestIdByDom(TID_WORKSPACE_FILE_CONFLICT_DIALOG, {
      timeoutMsg: "第二次保存没有出现冲突弹窗",
    });
    await clickVisibleTestId(TID_WORKSPACE_FILE_CONFLICT_RELOAD, "冲突弹窗重新加载按钮不可点击");
    await waitForTestIdGone(TID_WORKSPACE_FILE_CONFLICT_DIALOG, "重新加载后冲突弹窗没有关闭");
    await waitForEditorText("external");
    await waitForEditorTextGone("draft");
  });
});

async function prepareCase() {
  await rm(CASE_ROOT, { recursive: true, force: true });
  await mkdir(CASE_ROOT, { recursive: true });
  await writeFile(NOTE_PATH, "hello", "utf-8");
  await waitForDefaultWorkspaceReady();
  await openWorkspaceFileTree(DEFAULT_WORKSPACE);
  await clickWorkspaceFileTreeRow(CASE_ROOT);
  await waitForWorkspaceFileTreeRow(NOTE_PATH);
}

async function openNoteEditor() {
  await clickWorkspaceFileTreeRow(NOTE_PATH);
  await waitForTestIdByDom(TID_PREVIEW_PANE, { timeoutMsg: "文件预览没有打开" });
  await clickVisibleTestId(TID_WORKSPACE_FILE_EDIT_TRIGGER, "编辑按钮不可点击");
  await waitForTestIdByDom(TID_WORKSPACE_FILE_EDITOR, { timeoutMsg: "编辑器没有打开" });
}

async function appendToEditor(text: string) {
  const editor = await $(`[data-testid="${TID_WORKSPACE_FILE_EDITOR}"] .cm-content`);
  await editor.waitForDisplayed();
  await editor.click();
  await browser.keys(["End", "Enter", text]);
}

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

async function waitForEditorTextGone(text: string) {
  await browser.waitUntil(
    () =>
      browser.execute(
        (editorTestId, expected) => {
          const editor = document.querySelector(`[data-testid="${editorTestId}"] .cm-content`);
          return Boolean(editor) && !editor?.textContent?.includes(expected);
        },
        TID_WORKSPACE_FILE_EDITOR,
        text,
      ),
    { timeout: 10000, timeoutMsg: `编辑器内容仍然包含: ${text}` },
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
