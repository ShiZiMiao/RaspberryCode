import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  TID_PREVIEW_PANE,
  TID_WORKSPACE_FILE_EDIT_TRIGGER,
  TID_WORKSPACE_FILE_EDITOR,
  TID_WORKSPACE_FILE_READONLY_NOTICE,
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
  ensureSidePaneExpanded,
  openWorkspaceFileTree,
  waitForWorkspaceFileTreeRow,
} from "#e2e/helpers/workspace-file-tree";

const CASE_ROOT = join(DEFAULT_WORKSPACE, "e2e-file-editor-readonly");
const TOO_LARGE_PATH = join(CASE_ROOT, "too-large.txt");
const BINARY_PATH = join(CASE_ROOT, "binary.txt");
const LOCKED_PATH = join(CASE_ROOT, "locked.txt");

describe("工作区文件编辑只读态 E2E", () => {
  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
    await chmod(LOCKED_PATH, 0o666).catch(() => undefined);
    await rm(CASE_ROOT, { recursive: true, force: true });
  });

  it("超过编辑上限的文本文件进入只读态", async function () {
    this.timeout(240000);

    await prepareCase();
    // 编辑上限 2 MiB；写入 3 MiB 触发 too-large。
    await writeFile(TOO_LARGE_PATH, "a".repeat(3 * 1024 * 1024), "utf-8");
    await openFile(TOO_LARGE_PATH);
    await clickVisibleTestId(TID_WORKSPACE_FILE_EDIT_TRIGGER, "编辑按钮不可点击");
    await waitForVisibleTestIdText(
      TID_WORKSPACE_FILE_READONLY_NOTICE,
      /too large|过大/i,
      "超限文件没有显示只读提示",
    );
    await waitForTestIdGone(TID_WORKSPACE_FILE_EDITOR, "超限文件不应挂载编辑器");
  });

  it("二进制文件进入只读态", async function () {
    this.timeout(240000);

    await prepareCase();
    await writeFile(BINARY_PATH, Buffer.from([0x00, 0x01, 0x02, 0x03, 0x00, 0x04]));
    await openFile(BINARY_PATH);
    await clickVisibleTestId(TID_WORKSPACE_FILE_EDIT_TRIGGER, "编辑按钮不可点击");
    await waitForVisibleTestIdText(
      TID_WORKSPACE_FILE_READONLY_NOTICE,
      /binary|二进制/i,
      "二进制文件没有显示只读提示",
    );
    await waitForTestIdGone(TID_WORKSPACE_FILE_EDITOR, "二进制文件不应挂载编辑器");
  });

  it("只读文件保存失败后进入占用只读态", async function () {
    this.timeout(240000);
    if (process.platform !== "win32") {
      // POSIX 下 rename 覆盖只读文件由目录权限决定，无法用 chmod 模拟占用。
      this.skip();
    }

    await prepareCase();
    await writeFile(LOCKED_PATH, "locked", "utf-8");
    await chmod(LOCKED_PATH, 0o444);
    await openFile(LOCKED_PATH);
    await clickVisibleTestId(TID_WORKSPACE_FILE_EDIT_TRIGGER, "编辑按钮不可点击");
    await waitForTestIdByDom(TID_WORKSPACE_FILE_EDITOR, { timeoutMsg: "编辑器没有打开" });

    const editor = await $(`[data-testid="${TID_WORKSPACE_FILE_EDITOR}"] .cm-content`);
    await editor.waitForDisplayed();
    await editor.click();
    await browser.keys(["End", "Enter", "draft"]);

    await clickVisibleTestId(TID_WORKSPACE_FILE_SAVE_TRIGGER, "保存按钮不可点击");
    // 保存失败要等 rename 重试结束（约 6.4s）。E2E 没有 agent runtime，后台任务刷新
    // 可能把侧栏收起；重新展开后 store 里的占用只读态仍在。
    await browser.pause(8000);
    await ensureSidePaneExpanded();
    await waitForVisibleTestIdText(
      TID_WORKSPACE_FILE_READONLY_NOTICE,
      /in use|占用/i,
      "保存失败后没有进入占用只读态",
    );
    if ((await readFile(LOCKED_PATH, "utf-8")) !== "locked") {
      throw new Error("保存失败后磁盘内容被改写");
    }
  });
});

async function prepareCase() {
  await rm(CASE_ROOT, { recursive: true, force: true });
  await mkdir(CASE_ROOT, { recursive: true });
  await waitForDefaultWorkspaceReady();
  await openWorkspaceFileTree(DEFAULT_WORKSPACE);
  await clickWorkspaceFileTreeRow(CASE_ROOT);
}

async function openFile(path: string) {
  await waitForWorkspaceFileTreeRow(path);
  await clickWorkspaceFileTreeRow(path);
  await waitForTestIdByDom(TID_PREVIEW_PANE, { timeoutMsg: "文件预览没有打开" });
}

async function waitForVisibleTestIdText(testId: string, pattern: RegExp, timeoutMsg: string) {
  await browser.waitUntil(
    () =>
      browser.execute(
        (currentTestId, source) => {
          const regex = new RegExp(source);
          return Array.from(
            document.querySelectorAll<HTMLElement>(`[data-testid="${currentTestId}"]`),
          ).some(
            (element) =>
              element.getBoundingClientRect().width > 0 &&
              regex.test(element.textContent ?? ""),
          );
        },
        testId,
        pattern.source,
      ),
    { timeout: 20000, timeoutMsg },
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
