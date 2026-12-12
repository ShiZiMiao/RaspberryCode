import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  TID_PREVIEW_PANE,
  TID_WORKSPACE_FILE_EDITOR,
  TID_WORKSPACE_FILE_EDIT_TRIGGER,
  TID_WORKSPACE_FILE_SAVE_TRIGGER,
  TID_WORKSPACE_FILE_TREE_PANEL,
  TID_WORKSPACE_FILE_TREE_ROW,
  testId,
} from "@raspberrycode/shared/test-ids";
import {
  DEFAULT_WORKSPACE,
  clearAppData,
  clickTestIdByDom,
  waitForDefaultWorkspaceReady,
  waitForTestIdByDom,
} from "#e2e/helpers/desktop-app";
import { openProjectFileTree } from "#e2e/helpers/project-sidebar";

const CASE_ROOT = join(DEFAULT_WORKSPACE, "e2e-file-editor-save");
const FILE_PATH = join(CASE_ROOT, "note.txt");

describe("工作区文件编辑保存 E2E", () => {
  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
    await rm(CASE_ROOT, { recursive: true, force: true });
  });

  it("编辑文本并保存后磁盘内容更新", async function () {
    this.timeout(150000);

    await rm(CASE_ROOT, { recursive: true, force: true });
    await mkdir(CASE_ROOT, { recursive: true });
    await writeFile(FILE_PATH, "hello", "utf-8");
    await waitForDefaultWorkspaceReady();
    await openWorkspaceFileTree();
    await clickWorkspaceFileTreeRow(CASE_ROOT);
    await waitForWorkspaceFileTreeRow(FILE_PATH);
    await clickWorkspaceFileTreeRow(FILE_PATH);
    await waitForTestIdByDom(TID_PREVIEW_PANE, {
      timeoutMsg: "文件预览没有打开",
    });
    await clickTestIdByDom(TID_WORKSPACE_FILE_EDIT_TRIGGER, {
      timeoutMsg: "编辑按钮不可点击",
    });
    await waitForTestIdByDom(TID_WORKSPACE_FILE_EDITOR, {
      timeoutMsg: "编辑器没有打开",
    });

    const editor = await $(`[data-testid="${TID_WORKSPACE_FILE_EDITOR}"] .cm-content`);
    await editor.waitForDisplayed();
    await editor.click();
    await browser.keys(["End", "Enter", "world"]);

    const saveButton = await $(`[data-testid="${TID_WORKSPACE_FILE_SAVE_TRIGGER}"]`);
    await browser.waitUntil(async () => await saveButton.isEnabled(), {
      timeout: 10000,
      timeoutMsg: "编辑后保存按钮没有启用",
    });
    await saveButton.click();

    await browser.waitUntil(
      async () => (await readFile(FILE_PATH, "utf-8")).includes("world"),
      {
        timeout: 10000,
        timeoutMsg: "保存后磁盘内容没有更新",
      },
    );
  });
});

async function openWorkspaceFileTree() {
  await openProjectFileTree(DEFAULT_WORKSPACE, {
    timeoutMsg: "没有找到工作区文件树入口",
  });
  await waitForTestIdByDom(TID_WORKSPACE_FILE_TREE_PANEL, {
    timeoutMsg: "文件树面板没有打开",
  });
}

async function clickWorkspaceFileTreeRow(path: string) {
  await browser.waitUntil(
    async () =>
      browser.execute(
        (rowTestId) => {
          const row = Array.from(document.querySelectorAll<HTMLElement>("[data-testid]")).find(
            (element) => element.dataset.testid === rowTestId,
          );
          if (!row) {
            return false;
          }
          row.click();
          return true;
        },
        testId(TID_WORKSPACE_FILE_TREE_ROW, path),
      ),
    {
      timeout: 10000,
      timeoutMsg: `文件树没有可点击行: ${path}`,
    },
  );
}

async function waitForWorkspaceFileTreeRow(path: string) {
  await browser.waitUntil(
    async () =>
      browser.execute(
        (rowTestId) =>
          Array.from(document.querySelectorAll<HTMLElement>("[data-testid]")).some(
            (element) => element.dataset.testid === rowTestId,
          ),
        testId(TID_WORKSPACE_FILE_TREE_ROW, path),
      ),
    {
      timeout: 10000,
      timeoutMsg: `文件树没有显示目标路径: ${path}`,
    },
  );
}
