import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  TID_CONFIRM_DIALOG_CANCEL,
  TID_CONFIRM_DIALOG_CONFIRM,
  TID_PREVIEW_PANE,
  TID_WORKSPACE_FILE_EDIT_TRIGGER,
  TID_WORKSPACE_FILE_EDITOR,
} from "@raspberrycode/shared/test-ids";
import {
  DEFAULT_WORKSPACE,
  clearAppData,
  clickTestIdByDom,
  waitForDefaultWorkspaceReady,
  waitForTestIdByDom,
} from "#e2e/helpers/desktop-app";
import {
  clickSidePaneTabCloseButton,
  clickVisibleTestId,
  clickWorkspaceFileTreeRow,
  openWorkspaceFileTree,
  waitForConfirmDialogClosed,
  waitForSidePaneTabGone,
  waitForWorkspaceFileTreeRow,
} from "#e2e/helpers/workspace-file-tree";

const CASE_ROOT = join(DEFAULT_WORKSPACE, "e2e-file-editor-close");
const NOTE_PATH = join(CASE_ROOT, "note.txt");
const OTHER_PATH = join(CASE_ROOT, "other.txt");

describe("工作区文件编辑关闭与切换 E2E", () => {
  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
    await rm(CASE_ROOT, { recursive: true, force: true });
  });

  it("关闭脏 tab 支持取消、丢弃与保存", async function () {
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
    await clickTestIdByDom(TID_WORKSPACE_FILE_EDIT_TRIGGER, {
      timeoutMsg: "编辑按钮不可点击",
    });
    await waitForTestIdByDom(TID_WORKSPACE_FILE_EDITOR, { timeoutMsg: "编辑器没有打开" });
    await appendToEditor("world");

    // 取消（Escape）：tab 保留，草稿不丢。
    await clickSidePaneTabCloseButton("note.txt");
    await waitForTestIdByDom(TID_CONFIRM_DIALOG_CANCEL, {
      timeoutMsg: "关闭脏 tab 没有出现确认框",
    });
    await browser.keys("Escape");
    await waitForTestIdByDom(TID_WORKSPACE_FILE_EDITOR, {
      timeoutMsg: "取消关闭后编辑器消失了",
    });
    await waitForEditorText("world");

    // 丢弃：tab 关闭，磁盘保持原内容。
    await clickSidePaneTabCloseButton("note.txt");
    await waitForTestIdByDom(TID_CONFIRM_DIALOG_CANCEL, {
      timeoutMsg: "关闭脏 tab 没有出现确认框",
    });
    await clickTestIdByDom(TID_CONFIRM_DIALOG_CANCEL);
    await waitForSidePaneTabGone("note.txt");
    if ((await readFile(NOTE_PATH, "utf-8")) !== "hello") {
      throw new Error("丢弃后磁盘内容被改写");
    }

    // 保存：tab 关闭，磁盘写入草稿。
    // 关闭最后一个 tab 会收起右侧面板，需要重新从项目行打开文件树。
    await openWorkspaceFileTree(DEFAULT_WORKSPACE);
    await clickWorkspaceFileTreeRow(CASE_ROOT);
    await waitForWorkspaceFileTreeRow(NOTE_PATH);
    await clickWorkspaceFileTreeRow(NOTE_PATH);
    await waitForTestIdByDom(TID_PREVIEW_PANE, { timeoutMsg: "重新打开预览失败" });
    await clickTestIdByDom(TID_WORKSPACE_FILE_EDIT_TRIGGER, {
      timeoutMsg: "编辑按钮不可点击",
    });
    await waitForTestIdByDom(TID_WORKSPACE_FILE_EDITOR, { timeoutMsg: "编辑器没有打开" });
    await appendToEditor("again");
    await clickSidePaneTabCloseButton("note.txt");
    await waitForTestIdByDom(TID_CONFIRM_DIALOG_CONFIRM, {
      timeoutMsg: "关闭脏 tab 没有出现确认框",
    });
    await clickTestIdByDom(TID_CONFIRM_DIALOG_CONFIRM);
    await waitForSidePaneTabGone("note.txt");
    await browser.waitUntil(
      async () => (await readFile(NOTE_PATH, "utf-8")).includes("again"),
      { timeout: 10000, timeoutMsg: "保存关闭后磁盘内容没有更新" },
    );
  });

  it("切换文件时取消保留当前草稿，丢弃后切换", async function () {
    this.timeout(240000);

    await rm(CASE_ROOT, { recursive: true, force: true });
    await mkdir(CASE_ROOT, { recursive: true });
    await writeFile(NOTE_PATH, "hello", "utf-8");
    await writeFile(OTHER_PATH, "other", "utf-8");
    await waitForDefaultWorkspaceReady();
    await openWorkspaceFileTree(DEFAULT_WORKSPACE);
    await clickWorkspaceFileTreeRow(CASE_ROOT);
    await waitForWorkspaceFileTreeRow(NOTE_PATH);
    await waitForWorkspaceFileTreeRow(OTHER_PATH);
    await clickWorkspaceFileTreeRow(NOTE_PATH);
    await waitForTestIdByDom(TID_PREVIEW_PANE, { timeoutMsg: "文件预览没有打开" });
    await clickTestIdByDom(TID_WORKSPACE_FILE_EDIT_TRIGGER, {
      timeoutMsg: "编辑按钮不可点击",
    });
    await waitForTestIdByDom(TID_WORKSPACE_FILE_EDITOR, { timeoutMsg: "编辑器没有打开" });
    await appendToEditor("draft");

    // 取消（Escape）：不切换，草稿保留。
    await clickWorkspaceFileTreeRow(OTHER_PATH);
    await waitForTestIdByDom(TID_CONFIRM_DIALOG_CANCEL, {
      timeoutMsg: "切换脏文件没有出现确认框",
    });
    await browser.keys("Escape");
    await waitForConfirmDialogClosed();
    await waitForEditorText("draft");

    // 丢弃：切换到 other.txt。
    await clickWorkspaceFileTreeRow(OTHER_PATH);
    await waitForTestIdByDom(TID_CONFIRM_DIALOG_CANCEL, {
      timeoutMsg: "切换脏文件没有出现确认框",
    });
    await clickVisibleTestId(TID_CONFIRM_DIALOG_CANCEL, "确认框取消按钮不可点击");
    await waitForConfirmDialogClosed();
    // 预览正文由 @pierre/diffs 的 Shadow DOM 承载，textContent 读不到；
    // 导航结果以右侧面板 tab 标题为准。
    await browser.waitUntil(
      () =>
        browser.execute(() =>
          Array.from(document.querySelectorAll<HTMLElement>("[data-side-pane-tab-title]")).some(
            (element) => element.textContent?.includes("other.txt"),
          ),
        ),
      { timeout: 10000, timeoutMsg: "丢弃后没有切换到 other.txt" },
    );
  });
});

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
