import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  TID_PREVIEW_PANE,
  TID_WORKSPACE_FILE_AI_EDIT_SEND,
  TID_WORKSPACE_FILE_AI_EDIT_TRIGGER,
  TID_WORKSPACE_FILE_EDIT_TRIGGER,
  TID_WORKSPACE_FILE_EDITOR,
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

const CASE_ROOT = join(DEFAULT_WORKSPACE, "e2e-file-ai-edit");
const FILE_PATH = join(CASE_ROOT, "note.txt");

describe("文件选区 AI 编辑 E2E", () => {
  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
    await rm(CASE_ROOT, { recursive: true, force: true });
  });

  it("选区 AI 编辑把文件上下文加入对话", async function () {
    this.timeout(180000);

    await rm(CASE_ROOT, { recursive: true, force: true });
    await mkdir(CASE_ROOT, { recursive: true });
    await writeFile(FILE_PATH, "alpha\nbeta\ngamma\n", "utf-8");
    await waitForDefaultWorkspaceReady();
    await openWorkspaceFileTree();
    await clickWorkspaceFileTreeRow(CASE_ROOT);
    await waitForWorkspaceFileTreeRow(FILE_PATH);
    await clickWorkspaceFileTreeRow(FILE_PATH);
    await waitForTestIdByDom(TID_PREVIEW_PANE, { timeoutMsg: "文件预览没有打开" });
    await clickTestIdByDom(TID_WORKSPACE_FILE_EDIT_TRIGGER, {
      timeoutMsg: "编辑按钮不可点击",
    });
    await waitForTestIdByDom(TID_WORKSPACE_FILE_EDITOR, {
      timeoutMsg: "编辑器没有打开",
    });

    const editor = await $(`[data-testid="${TID_WORKSPACE_FILE_EDITOR}"] .cm-content`);
    await editor.waitForDisplayed();
    await editor.click();
    await browser.keys(["Control", "a"]);
    await waitForTestIdByDom(TID_WORKSPACE_FILE_AI_EDIT_TRIGGER, {
      timeoutMsg: "选区后没有出现 AI 编辑入口",
    });
    await clickTestIdByDom(TID_WORKSPACE_FILE_AI_EDIT_TRIGGER);

    const instruction = await $(
      `[data-testid="${TID_WORKSPACE_FILE_EDITOR}"] textarea`,
    );
    await instruction.waitForDisplayed();
    await instruction.click();
    await browser.keys("rewrite this");
    await clickTestIdByDom(TID_WORKSPACE_FILE_AI_EDIT_SEND, {
      timeoutMsg: "AI 编辑发送按钮不可点击",
    });

    await browser.waitUntil(
      () =>
        browser.execute(() => {
          // 上下文 pill 只展示本地化计数，文件路径在 hover 浮层里。
          const text = document.body.innerText;
          return text.includes("1 条评论") || text.includes("1 comment");
        }),
      { timeout: 15000, timeoutMsg: "对话输入区没有收到文件选区上下文" },
    );
  });

  it("外部写回后未修改的编辑器自动刷新", async function () {
    this.timeout(180000);

    await rm(CASE_ROOT, { recursive: true, force: true });
    await mkdir(CASE_ROOT, { recursive: true });
    await writeFile(FILE_PATH, "before\n", "utf-8");
    await waitForDefaultWorkspaceReady();
    await openWorkspaceFileTree();
    await clickWorkspaceFileTreeRow(CASE_ROOT);
    await waitForWorkspaceFileTreeRow(FILE_PATH);
    await clickWorkspaceFileTreeRow(FILE_PATH);
    await waitForTestIdByDom(TID_PREVIEW_PANE, { timeoutMsg: "文件预览没有打开" });
    await clickTestIdByDom(TID_WORKSPACE_FILE_EDIT_TRIGGER, {
      timeoutMsg: "编辑按钮不可点击",
    });
    await waitForTestIdByDom(TID_WORKSPACE_FILE_EDITOR, {
      timeoutMsg: "编辑器没有打开",
    });

    // 模拟 Agent 写回：编辑器未修改时 watcher 直接重新加载，不弹外部修改横幅。
    await writeFile(FILE_PATH, "after-agent-write\n", "utf-8");
    await browser.waitUntil(
      () =>
        browser.execute((editorTestId) => {
          const editor = document.querySelector(`[data-testid="${editorTestId}"] .cm-content`);
          return Boolean(editor?.textContent?.includes("after-agent-write"));
        }, TID_WORKSPACE_FILE_EDITOR),
      { timeout: 15000, timeoutMsg: "外部写回后编辑器没有自动刷新" },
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
