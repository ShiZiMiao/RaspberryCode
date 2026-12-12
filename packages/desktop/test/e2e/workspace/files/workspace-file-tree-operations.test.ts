import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  TID_CONFIRM_DIALOG_CONFIRM,
  TID_WORKSPACE_FILE_EDITOR,
  TID_WORKSPACE_FILE_TREE_DELETE_ITEM,
  TID_WORKSPACE_FILE_TREE_INLINE_INPUT,
  TID_WORKSPACE_FILE_TREE_NEW_FILE_ITEM,
  TID_WORKSPACE_FILE_TREE_NEW_FOLDER_ITEM,
  TID_WORKSPACE_FILE_TREE_PANEL,
  TID_WORKSPACE_FILE_TREE_RENAME_ITEM,
  TID_WORKSPACE_FILE_TREE_ROW,
  TID_WORKSPACE_FILE_TREE_UPLOAD_ITEM,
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

const CASE_ROOT = join(DEFAULT_WORKSPACE, "e2e-file-tree-operations");
const NOTE_PATH = join(CASE_ROOT, "note.txt");
const CREATED_PATH = join(CASE_ROOT, "created.txt");
const CREATED_DIRECTORY_PATH = join(CASE_ROOT, "new-folder");
const RENAMED_PATH = join(CASE_ROOT, "renamed.txt");
const UPLOAD_SOURCE_PATH = join(DEFAULT_WORKSPACE, "e2e-file-tree-upload-source.txt");
const UPLOADED_PATH = join(CASE_ROOT, "e2e-file-tree-upload-source.txt");

describe("工作区文件树写操作 E2E", () => {
  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
    await rm(CASE_ROOT, { recursive: true, force: true });
    await rm(UPLOAD_SOURCE_PATH, { force: true });
  });

  it("新建文件/文件夹、重命名、删除与上传", async function () {
    this.timeout(240000);

    await rm(CASE_ROOT, { recursive: true, force: true });
    await mkdir(CASE_ROOT, { recursive: true });
    await writeFile(NOTE_PATH, "hello", "utf-8");
    await waitForDefaultWorkspaceReady();
    await openWorkspaceFileTree();
    await clickWorkspaceFileTreeRow(CASE_ROOT);
    await waitForWorkspaceFileTreeRow(NOTE_PATH);

    // 新建文件：行内输入确认后落盘，并直接进入编辑态。
    await openWorkspaceFileTreeRowContextMenu(CASE_ROOT);
    await clickVisibleTestId(TID_WORKSPACE_FILE_TREE_NEW_FILE_ITEM, "右键菜单没有新建文件项");
    await waitForTestIdByDom(TID_WORKSPACE_FILE_TREE_INLINE_INPUT, {
      timeoutMsg: "新建文件没有出现行内输入框",
    });
    await submitInlineInput("created.txt");
    await waitForPathExists(CREATED_PATH, "新建文件没有落盘");
    await waitForTestIdByDom(TID_WORKSPACE_FILE_EDITOR, {
      timeoutMsg: "新建文件没有直接进入编辑态",
    });

    // 新建文件夹。
    await openWorkspaceFileTreeRowContextMenu(CASE_ROOT);
    await clickVisibleTestId(TID_WORKSPACE_FILE_TREE_NEW_FOLDER_ITEM, "右键菜单没有新建文件夹项");
    await waitForTestIdByDom(TID_WORKSPACE_FILE_TREE_INLINE_INPUT, {
      timeoutMsg: "新建文件夹没有出现行内输入框",
    });
    await submitInlineInput("new-folder");
    await waitForPathExists(CREATED_DIRECTORY_PATH, "新建文件夹没有落盘");

    // 重命名：扩展名固定，只改基础名。
    await openWorkspaceFileTreeRowContextMenu(NOTE_PATH);
    await clickVisibleTestId(TID_WORKSPACE_FILE_TREE_RENAME_ITEM, "右键菜单没有重命名项");
    await waitForTestIdByDom(TID_WORKSPACE_FILE_TREE_INLINE_INPUT, {
      timeoutMsg: "重命名没有出现行内输入框",
    });
    await submitInlineInput("renamed");
    await waitForPathExists(RENAMED_PATH, "重命名后新路径没有落盘");
    await waitForPathGone(NOTE_PATH, "重命名后旧路径仍然存在");

    // 删除：确认后关闭对应 tab 并刷新目录。
    await openWorkspaceFileTreeRowContextMenu(RENAMED_PATH);
    await clickVisibleTestId(TID_WORKSPACE_FILE_TREE_DELETE_ITEM, "右键菜单没有删除项");
    await clickTestIdByDom(TID_CONFIRM_DIALOG_CONFIRM, {
      timeoutMsg: "删除确认框没有出现",
    });
    await waitForPathGone(RENAMED_PATH, "删除后文件仍然存在");

    // 上传：只替换系统文件选择框，保留 renderer → preload → main → Host 的真实链路。
    await writeFile(UPLOAD_SOURCE_PATH, "uploaded-content", "utf-8");
    const picker = await browser.electron.mock("dialog", "showOpenDialog");
    await picker.mockResolvedValueOnce({ canceled: false, filePaths: [UPLOAD_SOURCE_PATH] });
    await openWorkspaceFileTreeRowContextMenu(CASE_ROOT);
    await clickVisibleTestId(TID_WORKSPACE_FILE_TREE_UPLOAD_ITEM, "右键菜单没有上传项");
    await waitForFileContent(UPLOADED_PATH, "uploaded-content");
  });

  it("新建文件重名时保留输入框并提示", async function () {
    this.timeout(240000);

    await rm(CASE_ROOT, { recursive: true, force: true });
    await mkdir(CASE_ROOT, { recursive: true });
    await writeFile(NOTE_PATH, "hello", "utf-8");
    await waitForDefaultWorkspaceReady();
    await openWorkspaceFileTree();
    await clickWorkspaceFileTreeRow(CASE_ROOT);
    await waitForWorkspaceFileTreeRow(NOTE_PATH);

    await openWorkspaceFileTreeRowContextMenu(CASE_ROOT);
    await clickVisibleTestId(TID_WORKSPACE_FILE_TREE_NEW_FILE_ITEM, "右键菜单没有新建文件项");
    await waitForTestIdByDom(TID_WORKSPACE_FILE_TREE_INLINE_INPUT, {
      timeoutMsg: "新建文件没有出现行内输入框",
    });
    await submitInlineInput("note.txt");

    // 重名不落盘：输入框保持打开并显示重名提示。
    await browser.waitUntil(
      () =>
        browser.execute((inputTestId) => {
          const input = document.querySelector(`[data-testid="${inputTestId}"]`);
          const text = document.body.innerText;
          return (
            Boolean(input) &&
            (text.includes("已有同名") || text.includes("already exists"))
          );
        }, TID_WORKSPACE_FILE_TREE_INLINE_INPUT),
      { timeout: 10000, timeoutMsg: "重名新建没有提示" },
    );
    if ((await readFile(NOTE_PATH, "utf-8")) !== "hello") {
      throw new Error("重名新建覆盖了原文件");
    }
  });

  it("拖拽文件到目录行上传", async function () {
    this.timeout(240000);

    await rm(CASE_ROOT, { recursive: true, force: true });
    await mkdir(CASE_ROOT, { recursive: true });
    await waitForDefaultWorkspaceReady();
    await openWorkspaceFileTree();
    await clickWorkspaceFileTreeRow(CASE_ROOT);

    const dropped = await browser.execute((rowTestId) => {
      const row = Array.from(document.querySelectorAll<HTMLElement>("[data-testid]")).find(
        (element) => element.dataset.testid === rowTestId,
      );
      if (!row) {
        return false;
      }
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(
        new File(["drag-content"], "dragged.txt", { type: "text/plain" }),
      );
      row.dispatchEvent(
        new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }),
      );
      return true;
    }, testId(TID_WORKSPACE_FILE_TREE_ROW, CASE_ROOT));
    if (!dropped) {
      throw new Error("目录行不存在");
    }
    await waitForFileContent(join(CASE_ROOT, "dragged.txt"), "drag-content");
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

async function openWorkspaceFileTreeRowContextMenu(path: string) {
  // 上一个菜单的退场动画期间旧菜单项仍在 DOM 里；先等它卸载，避免点到已关闭菜单的项。
  await browser.waitUntil(
    () => browser.execute(() => !document.querySelector('[role="menu"]')),
    { timeout: 5000, timeoutMsg: "上一个右键菜单没有关闭" },
  );
  const opened = await browser.execute(
    (rowTestId) => {
      const row = Array.from(document.querySelectorAll<HTMLElement>("[data-testid]")).find(
        (element) => element.dataset.testid === rowTestId,
      );
      if (!row) {
        return false;
      }
      // Radix ContextMenu 监听真实 contextmenu 事件；坐标取行中心，避免落到行内按钮上。
      const rect = row.getBoundingClientRect();
      row.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2,
        }),
      );
      return true;
    },
    testId(TID_WORKSPACE_FILE_TREE_ROW, path),
  );
  if (!opened) {
    throw new Error(`文件树没有可右键的行: ${path}`);
  }
}

/** 只点击当前可见的菜单项，避免命中退场动画中的旧菜单。 */
async function clickVisibleTestId(targetTestId: string, timeoutMsg: string) {
  await browser.waitUntil(
    () =>
      browser.execute((currentTestId) => {
        const element = Array.from(
          document.querySelectorAll<HTMLElement>(`[data-testid="${currentTestId}"]`),
        ).find((item) => item.getBoundingClientRect().width > 0);
        if (!element) {
          return false;
        }
        element.click();
        return true;
      }, targetTestId),
    { timeout: 10000, timeoutMsg },
  );
}

async function submitInlineInput(value: string) {
  const applied = await browser.execute(
    (inputTestId, nextValue) => {
      const input = document.querySelector<HTMLInputElement>(
        `[data-testid="${inputTestId}"]`,
      );
      if (!input) {
        return false;
      }
      input.focus();
      // React 受控输入必须走原生 setter + input 事件，直接赋值不会触发 onChange。
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, nextValue);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    },
    TID_WORKSPACE_FILE_TREE_INLINE_INPUT,
    value,
  );
  if (!applied) {
    throw new Error("行内输入框不存在");
  }
  // 直接派发 keydown：WebDriver 键盘事件依赖焦点，菜单关闭后的焦点恢复可能抢走输入框焦点。
  const submitted = await browser.execute((inputTestId) => {
    const input = document.querySelector<HTMLInputElement>(`[data-testid="${inputTestId}"]`);
    if (!input) {
      return false;
    }
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
    return true;
  }, TID_WORKSPACE_FILE_TREE_INLINE_INPUT);
  if (!submitted) {
    throw new Error("行内输入框在提交前消失");
  }
}

async function waitForPathExists(path: string, timeoutMsg: string) {
  await browser.waitUntil(
    async () => {
      try {
        await access(path);
        return true;
      } catch {
        return false;
      }
    },
    { timeout: 15000, timeoutMsg },
  );
}

async function waitForPathGone(path: string, timeoutMsg: string) {
  await browser.waitUntil(
    async () => {
      try {
        await access(path);
        return false;
      } catch {
        return true;
      }
    },
    { timeout: 15000, timeoutMsg },
  );
}

async function waitForFileContent(path: string, expected: string) {
  await browser.waitUntil(
    async () => {
      try {
        return (await readFile(path, "utf-8")) === expected;
      } catch {
        return false;
      }
    },
    { timeout: 15000, timeoutMsg: `上传后文件内容不匹配: ${path}` },
  );
}
