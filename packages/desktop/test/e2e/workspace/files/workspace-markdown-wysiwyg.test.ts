import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  TID_PREVIEW_PANE,
  TID_WORKSPACE_FILE_EDIT_TRIGGER,
  TID_WORKSPACE_FILE_EDITOR,
  TID_WORKSPACE_FILE_SAVE_TRIGGER,
  TID_WORKSPACE_FILE_TREE_PANEL,
  TID_WORKSPACE_FILE_TREE_ROW,
  TID_WORKSPACE_MARKDOWN_EDITOR,
  TID_WORKSPACE_MARKDOWN_MODE_BAR,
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
import {
  clickVisibleTestId,
  ensureSidePaneExpanded,
} from "#e2e/helpers/workspace-file-tree";

const CASE_ROOT = join(DEFAULT_WORKSPACE, "e2e-markdown-wysiwyg");
const MARKDOWN_PATH = join(CASE_ROOT, "note.md");
const IMAGE_MARKDOWN_PATH = join(CASE_ROOT, "with-image.md");
const TABLE_MARKDOWN_PATH = join(CASE_ROOT, "table.md");
const BOLD_MARKDOWN_PATH = join(CASE_ROOT, "bold.md");

describe("Markdown 可视化编辑 E2E", () => {
  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
    await rm(CASE_ROOT, { recursive: true, force: true });
  });

  it("可视化编辑并保存 Markdown", async function () {
    this.timeout(180000);

    await rm(CASE_ROOT, { recursive: true, force: true });
    await mkdir(CASE_ROOT, { recursive: true });
    await writeFile(MARKDOWN_PATH, "# Title\n\nHello world\n", "utf-8");
    await waitForDefaultWorkspaceReady();
    await openWorkspaceFileTree();
    await clickWorkspaceFileTreeRow(CASE_ROOT);
    await waitForWorkspaceFileTreeRow(MARKDOWN_PATH);
    await clickWorkspaceFileTreeRow(MARKDOWN_PATH);
    await waitForTestIdByDom(TID_PREVIEW_PANE, { timeoutMsg: "Markdown 预览没有打开" });
    await clickTestIdByDom(TID_WORKSPACE_FILE_EDIT_TRIGGER, {
      timeoutMsg: "编辑按钮不可点击",
    });
    await waitForTestIdByDom(TID_WORKSPACE_MARKDOWN_EDITOR, {
      timeoutMsg: "Markdown 可视化编辑器没有打开",
    });

    const contentEditable = await $(
      `[data-testid="${TID_WORKSPACE_MARKDOWN_EDITOR}"] [contenteditable="true"]`,
    );
    await contentEditable.waitForDisplayed();
    await contentEditable.click();
    await browser.keys(["End", "Enter", "updated"]);
    await browser.waitUntil(
      async () => (await contentEditable.getText()).includes("updated"),
      { timeout: 10000, timeoutMsg: "可视化编辑器没有接收输入" },
    );

    const saveButton = await $(`[data-testid="${TID_WORKSPACE_FILE_SAVE_TRIGGER}"]`);
    await browser.waitUntil(async () => await saveButton.isEnabled(), {
      timeout: 10000,
      timeoutMsg: "编辑后保存按钮没有启用",
    });
    await saveButton.click();

    await browser.waitUntil(
      async () => {
        const content = await readFile(MARKDOWN_PATH, "utf-8");
        return content.includes("updated") && content.includes("# Title");
      },
      { timeout: 10000, timeoutMsg: "保存后 Markdown 内容不正确" },
    );
  });

  it("包含图片的 Markdown 回退源码模式", async function () {
    this.timeout(180000);

    await rm(CASE_ROOT, { recursive: true, force: true });
    await mkdir(CASE_ROOT, { recursive: true });
    await writeFile(IMAGE_MARKDOWN_PATH, "# Image\n\n![alt](./pic.png)\n", "utf-8");
    await waitForDefaultWorkspaceReady();
    await openWorkspaceFileTree();
    await clickWorkspaceFileTreeRow(CASE_ROOT);
    await waitForWorkspaceFileTreeRow(IMAGE_MARKDOWN_PATH);
    await clickWorkspaceFileTreeRow(IMAGE_MARKDOWN_PATH);
    await waitForTestIdByDom(TID_PREVIEW_PANE, { timeoutMsg: "Markdown 预览没有打开" });
    await clickTestIdByDom(TID_WORKSPACE_FILE_EDIT_TRIGGER, {
      timeoutMsg: "编辑按钮不可点击",
    });
    await waitForTestIdByDom(TID_WORKSPACE_MARKDOWN_MODE_BAR, {
      timeoutMsg: "Markdown 模式切换条没有出现",
    });
    await waitForTestIdByDom(TID_WORKSPACE_FILE_EDITOR, {
      timeoutMsg: "包含图片的 Markdown 没有回退到源码编辑器",
    });
    const modeBarText = await browser.execute((barTestId) => {
      const bar = document.querySelector(`[data-testid="${barTestId}"]`);
      return bar?.textContent ?? "";
    }, TID_WORKSPACE_MARKDOWN_MODE_BAR);
    if (!modeBarText.includes("源码")) {
      throw new Error(`模式切换条没有提示源码模式: ${modeBarText}`);
    }
  });

  it("GFM 表格在可视化编辑后保持 Markdown 结构", async function () {
    this.timeout(180000);

    await rm(CASE_ROOT, { recursive: true, force: true });
    await mkdir(CASE_ROOT, { recursive: true });
    await writeFile(
      TABLE_MARKDOWN_PATH,
      "# Table\n\n| Name | Value |\n| --- | --- |\n| a | 1 |\n",
      "utf-8",
    );
    await waitForDefaultWorkspaceReady();
    await openWorkspaceFileTree();
    await clickWorkspaceFileTreeRow(CASE_ROOT);
    await waitForWorkspaceFileTreeRow(TABLE_MARKDOWN_PATH);
    await clickWorkspaceFileTreeRow(TABLE_MARKDOWN_PATH);
    await waitForTestIdByDom(TID_PREVIEW_PANE, { timeoutMsg: "Markdown 预览没有打开" });
    await clickTestIdByDom(TID_WORKSPACE_FILE_EDIT_TRIGGER, {
      timeoutMsg: "编辑按钮不可点击",
    });
    await waitForTestIdByDom(TID_WORKSPACE_MARKDOWN_EDITOR, {
      timeoutMsg: "表格 Markdown 没有进入可视化编辑器",
    });
    await browser.waitUntil(
      () =>
        browser.execute((editorTestId) => {
          const editor = document.querySelector(`[data-testid="${editorTestId}"]`);
          return Boolean(editor?.querySelector("table"));
        }, TID_WORKSPACE_MARKDOWN_EDITOR),
      { timeout: 10000, timeoutMsg: "可视化编辑器没有渲染表格" },
    );

    await ensureSidePaneExpanded();
    await clickMarkdownContentEditable();
    await browser.keys(["End", "Enter", "updated"]);
    await waitForMarkdownEditorText("updated");
    // 前一个用例的 tab 仍挂着自己的保存按钮；只点当前可见的那个。
    await clickVisibleTestId(TID_WORKSPACE_FILE_SAVE_TRIGGER, "保存按钮不可点击");
    await browser.waitUntil(
      async () => {
        const content = await readFile(TABLE_MARKDOWN_PATH, "utf-8");
        // 输入落在表头单元格里，断言表格分隔行与数据行仍在，且编辑内容已保存。
        return (
          content.includes("| --- | --- |") &&
          content.includes("| a | 1 |") &&
          content.includes("updated")
        );
      },
      { timeout: 10000, timeoutMsg: "保存后表格 Markdown 结构丢失" },
    );
  });

  it("工具栏加粗后保存为 Markdown 粗体", async function () {
    this.timeout(180000);

    await rm(CASE_ROOT, { recursive: true, force: true });
    await mkdir(CASE_ROOT, { recursive: true });
    await writeFile(BOLD_MARKDOWN_PATH, "hello\n", "utf-8");
    await waitForDefaultWorkspaceReady();
    await openWorkspaceFileTree();
    await clickWorkspaceFileTreeRow(CASE_ROOT);
    await waitForWorkspaceFileTreeRow(BOLD_MARKDOWN_PATH);
    await clickWorkspaceFileTreeRow(BOLD_MARKDOWN_PATH);
    await waitForTestIdByDom(TID_PREVIEW_PANE, { timeoutMsg: "Markdown 预览没有打开" });
    await clickTestIdByDom(TID_WORKSPACE_FILE_EDIT_TRIGGER, {
      timeoutMsg: "编辑按钮不可点击",
    });
    await waitForTestIdByDom(TID_WORKSPACE_MARKDOWN_EDITOR, {
      timeoutMsg: "Markdown 可视化编辑器没有打开",
    });

    // 后台任务刷新会周期性收起侧栏并卸载编辑器；加粗 → 保存整段连续完成，失败时重试。
    let verified = false;
    for (let attempt = 0; attempt < 3 && !verified; attempt += 1) {
      await ensureSidePaneExpanded();
      try {
        await clickMarkdownContentEditable();
      } catch {
        continue;
      }
      await browser.keys(["Control", "a"]);
      await clickButtonByAriaLabel(["粗体", "Bold"]);
      if (!(await isVisibleTestIdEnabled(TID_WORKSPACE_FILE_SAVE_TRIGGER))) {
        continue;
      }
      await clickVisibleTestId(TID_WORKSPACE_FILE_SAVE_TRIGGER, "保存按钮不可点击");
      verified = await browser
        .waitUntil(async () => (await readFile(BOLD_MARKDOWN_PATH, "utf-8")).includes("**hello**"), {
          timeout: 5000,
        })
        .then(
          () => true,
          () => false,
        );
    }
    if (!verified) {
      throw new Error("加粗后保存的 Markdown 没有粗体标记");
    }
  });
});

async function isVisibleTestIdEnabled(testId: string) {
  return (await browser.execute((currentTestId) => {
    const element = Array.from(
      document.querySelectorAll<HTMLButtonElement>(`[data-testid="${currentTestId}"]`),
    ).find((item) => item.getBoundingClientRect().width > 0);
    return Boolean(element) && !element!.disabled;
  }, testId)) as boolean;
}

async function clickMarkdownContentEditable() {
  // 用 WebDriver 原生点击而不是 DOM click：contenteditable 需要真实焦点才能接收键盘输入。
  const editable = await $(
    `[data-testid="${TID_WORKSPACE_MARKDOWN_EDITOR}"] [contenteditable="true"]`,
  );
  await editable.waitForDisplayed();
  await editable.click();
}

async function waitForMarkdownEditorText(text: string) {
  await browser.waitUntil(
    () =>
      browser.execute(
        (editorTestId, expected) => {
          const editable = document.querySelector(
            `[data-testid="${editorTestId}"] [contenteditable="true"]`,
          );
          return Boolean(editable?.textContent?.includes(expected));
        },
        TID_WORKSPACE_MARKDOWN_EDITOR,
        text,
      ),
    { timeout: 10000, timeoutMsg: `可视化编辑器没有接收输入: ${text}` },
  );
}

async function clickButtonByAriaLabel(labels: string[]) {
  await browser.waitUntil(
    () =>
      browser.execute((expectedLabels) => {
        const button = Array.from(
          document.querySelectorAll<HTMLButtonElement>("button[aria-label]"),
        ).find(
          (element) =>
            element.getBoundingClientRect().width > 0 &&
            expectedLabels.includes(element.getAttribute("aria-label") ?? ""),
        );
        if (!button) {
          return false;
        }
        button.click();
        return true;
      }, labels),
    { timeout: 10000, timeoutMsg: `没有找到工具栏按钮: ${labels.join("/")}` },
  );
}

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
