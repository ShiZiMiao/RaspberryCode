import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  TID_PREVIEW_FIND_COUNT,
  TID_PREVIEW_FIND_INPUT,
  TID_PREVIEW_FIND_TRIGGER,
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
  clickSidePaneTabCloseButton,
  clickVisibleTestId,
  clickWorkspaceFileTreeRow,
  ensureSidePaneExpanded,
  openWorkspaceFileTree,
  waitForSidePaneTabGone,
  waitForWorkspaceFileTreeRow,
} from "#e2e/helpers/workspace-file-tree";

const CASE_ROOT = join(DEFAULT_WORKSPACE, "e2e-file-find");
const FILE_PATH = join(CASE_ROOT, "find-me.ts");
const OTHER_PATH = join(CASE_ROOT, "other.ts");
const MD_PATH = join(CASE_ROOT, "note.md");
const FILE_NAME = "find-me.ts";
// 120 行让首个命中落在可视区外，验证查找会滚动定位；大小写与单行多命中覆盖匹配规则。
const FILE_LINES = Array.from({ length: 120 }, (_, index) => `const value${index} = ${index};`);
FILE_LINES[99] = "const needle = 1;";
FILE_LINES[100] = "const NEEDLE = 2;";
FILE_LINES[101] = 'const haystack = "needle needle";';
FILE_LINES[102] = 'const pattern = "a.b(c)";';
const FILE_CONTENT = FILE_LINES.join("\n");
const FIND_KEYS = process.platform === "darwin" ? ["Meta", "f"] : ["Control", "f"];

describe("工作区文件内查找 E2E", () => {
  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
    await rm(CASE_ROOT, { recursive: true, force: true });
  });

  it("预览态查找命中、导航、滚动与标题栏入口，编辑态打开 CodeMirror 搜索面板", async function () {
    this.timeout(240000);

    await rm(CASE_ROOT, { recursive: true, force: true });
    await mkdir(CASE_ROOT, { recursive: true });
    await writeFile(FILE_PATH, FILE_CONTENT, "utf-8");
    await writeFile(OTHER_PATH, "const other = 1;", "utf-8");
    await waitForDefaultWorkspaceReady();
    await openWorkspaceFileTree(DEFAULT_WORKSPACE);
    await clickWorkspaceFileTreeRow(CASE_ROOT);
    await waitForWorkspaceFileTreeRow(FILE_PATH);
    await clickWorkspaceFileTreeRow(FILE_PATH);
    await waitForTestIdByDom(TID_PREVIEW_PANE, { timeoutMsg: "文件预览没有打开" });
    await ensureSidePaneExpanded();

    // 点击预览正文把焦点收进文件区；Cmd/Ctrl+F 应打开文件查找而不是任务查找。
    await browser.execute((paneTestId) => {
      const pane = document.querySelector<HTMLElement>(`[data-testid="${paneTestId}"]`);
      pane?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    }, TID_PREVIEW_PANE);
    await browser.keys(FIND_KEYS);
    await waitForTestIdByDom(TID_PREVIEW_FIND_INPUT, { timeoutMsg: "文件查找条没有打开" });

    const input = await $(`[data-testid="${TID_PREVIEW_FIND_INPUT}"]`);
    await input.waitForDisplayed();
    await input.click();
    await input.setValue("needle");

    // 大小写不敏感 + 单行多命中：needle / NEEDLE / "needle needle" 共 4 处。
    await waitForFindCount("1/4");
    // 命中高亮注册在 document 级 HighlightRegistry，Range 指向 @pierre/diffs 的 Shadow DOM。
    await browser.waitUntil(
      () =>
        browser.execute(() => {
          const registry = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
          return Boolean(registry && registry.size > 0);
        }),
      { timeout: 10000, timeoutMsg: "文件查找没有注册高亮" },
    );
    // 首个命中在第 100 行，初始视口在文件顶部，查找必须把它滚进可视区。
    await browser.waitUntil(() => isCodeLineVisible(100), {
      timeout: 10000,
      timeoutMsg: "查找没有滚动到命中行",
    });

    await browser.keys(["Enter"]);
    await waitForFindCount("2/4");
    await browser.keys(["Shift", "Enter"]);
    await waitForFindCount("1/4");

    // 跨 token 命中：const / needle / = / 1 在 Shiki 输出里是不同文本节点，Range 必须覆盖完整查询词。
    await input.setValue("const needle = 1");
    await waitForFindCount("1/1");
    await browser.waitUntil(
      async () => (await readActiveFindHighlightText()) === "const needle = 1",
      { timeout: 10000, timeoutMsg: "跨 token 命中没有生成完整 Range" },
    );

    // 正则元字符按字面量匹配，不能被当作正则语法。
    await input.setValue("a.b(c)");
    await waitForFindCount("1/1");

    await browser.keys(["Escape"]);
    await waitForFindBarGone();
    await browser.waitUntil(
      () =>
        browser.execute(() => {
          const registry = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
          return !registry || registry.size === 0;
        }),
      { timeout: 10000, timeoutMsg: "关闭查找后高亮没有清除" },
    );

    // 标题栏入口：关闭后保留查询词，点击按钮重新打开、恢复命中并聚焦输入框。
    await clickVisibleTestId(TID_PREVIEW_FIND_TRIGGER, "标题栏查找按钮不可点击");
    await waitForTestIdByDom(TID_PREVIEW_FIND_INPUT, { timeoutMsg: "标题栏查找按钮没有打开查找条" });
    await waitForFindCount("1/1");
    await browser.waitUntil(
      () =>
        browser.execute(
          (inputTestId) =>
            document.activeElement?.getAttribute("data-testid") === inputTestId,
          TID_PREVIEW_FIND_INPUT,
        ),
      { timeout: 10000, timeoutMsg: "重新打开查找条后输入框没有获得焦点" },
    );

    // 无命中时计数为 0/0，导航不产生新状态。
    const reopenedInput = await $(`[data-testid="${TID_PREVIEW_FIND_INPUT}"]`);
    await reopenedInput.waitForDisplayed();
    await reopenedInput.setValue("zzz-not-found");
    await waitForFindCount("0/0");
    await browser.keys(["Enter"]);
    await waitForFindCount("0/0");

    // 切换文件时查找条关闭，不把上一个文件的查询带到新文件。
    await clickWorkspaceFileTreeRow(OTHER_PATH);
    await waitForFindBarGone();
    await clickWorkspaceFileTreeRow(FILE_PATH);
    await waitForFindBarGone();

    await ensureSidePaneExpanded();
    await clickVisibleTestId(TID_WORKSPACE_FILE_EDIT_TRIGGER, "编辑按钮不可点击");
    await waitForTestIdByDom(TID_WORKSPACE_FILE_EDITOR, { timeoutMsg: "编辑器没有打开" });
    const editor = await $(`[data-testid="${TID_WORKSPACE_FILE_EDITOR}"] .cm-content`);
    await editor.waitForDisplayed();
    await editor.click();
    await browser.keys(FIND_KEYS);
    await browser.waitUntil(
      () => browser.execute(() => Boolean(document.querySelector(".cm-search"))),
      { timeout: 10000, timeoutMsg: "CodeMirror 搜索面板没有打开" },
    );
    await browser.keys(["Escape"]);
    await browser.waitUntil(
      () => browser.execute(() => !document.querySelector(".cm-search")),
      { timeout: 10000, timeoutMsg: "CodeMirror 搜索面板没有关闭" },
    );

    // 文件区外回退：关闭文件 tab 后 Cmd/Ctrl+F 仍打开任务内查找。
    await clickSidePaneTabCloseButton(FILE_NAME);
    await waitForSidePaneTabGone(FILE_NAME);
    await browser.keys(FIND_KEYS);
    await browser.waitUntil(
      () =>
        browser.execute(() =>
          [...document.querySelectorAll('[role="dialog"] h2')].some(
            (title) => title.textContent === "在任务中查找",
          ),
        ),
      { timeout: 10000, timeoutMsg: "文件区外 Cmd/Ctrl+F 没有打开任务内查找" },
    );
    await browser.keys(["Escape"]);
  });

  it("Markdown 渲染预览不提供文件查找入口", async function () {
    this.timeout(120000);

    await writeFile(MD_PATH, "# Title\n\nneedle", "utf-8");
    await waitForDefaultWorkspaceReady();
    await openWorkspaceFileTree(DEFAULT_WORKSPACE);
    await clickWorkspaceFileTreeRow(CASE_ROOT);
    await waitForWorkspaceFileTreeRow(MD_PATH);
    await clickWorkspaceFileTreeRow(MD_PATH);
    await waitForTestIdByDom(TID_PREVIEW_PANE, { timeoutMsg: "Markdown 预览没有打开" });
    await browser.waitUntil(
      () => browser.execute(() => Boolean(document.querySelector("[data-markdown-preview]"))),
      { timeout: 10000, timeoutMsg: "Markdown 渲染预览没有挂载" },
    );

    // 渲染型 Markdown 不在文件查找范围：标题栏不出现查找入口，Cmd/Ctrl+F 也不打开文件查找条。
    expect(
      await browser.execute(
        (triggerTestId) => Boolean(document.querySelector(`[data-testid="${triggerTestId}"]`)),
        TID_PREVIEW_FIND_TRIGGER,
      ),
    ).toBe(false);
    await browser.keys(FIND_KEYS);
    await browser.pause(300);
    expect(
      await browser.execute(() => Boolean(document.querySelector("[data-preview-find-bar]"))),
    ).toBe(false);
    expect(
      await browser.execute(() =>
        [...document.querySelectorAll('[role="dialog"] h2')].some(
          (title) => title.textContent === "在任务中查找",
        ),
      ),
    ).toBe(false);
  });
});

async function waitForFindCount(expected: string) {
  await browser.waitUntil(
    () =>
      browser.execute(
        (countTestId, expectedText) =>
          document.querySelector<HTMLElement>(`[data-testid="${countTestId}"]`)?.textContent ===
          expectedText,
        TID_PREVIEW_FIND_COUNT,
        expected,
      ),
    { timeout: 10000, timeoutMsg: `查找计数没有变成 ${expected}` },
  );
}

async function waitForFindBarGone() {
  await browser.waitUntil(
    () => browser.execute(() => !document.querySelector("[data-preview-find-bar]")),
    { timeout: 10000, timeoutMsg: "文件查找条没有关闭" },
  );
}

async function readActiveFindHighlightText(): Promise<string | null> {
  return browser.execute(() => {
    const registry = (CSS as unknown as { highlights?: Map<string, Iterable<Range>> }).highlights;
    if (!registry) {
      return null;
    }
    for (const [name, highlight] of registry) {
      if (name.endsWith("-active")) {
        return [...highlight].map((range) => range.toString()).join("|");
      }
    }
    return null;
  });
}

async function isCodeLineVisible(lineNumber: number): Promise<boolean> {
  return browser.execute((line) => {
    const findLine = (root: ParentNode): HTMLElement | null => {
      const direct = root.querySelector<HTMLElement>(`[data-line="${line}"]`);
      if (direct) {
        return direct;
      }
      for (const element of root.querySelectorAll<HTMLElement>("*")) {
        if (!element.shadowRoot) {
          continue;
        }
        const found = findLine(element.shadowRoot);
        if (found) {
          return found;
        }
      }
      return null;
    };
    const pane = document.querySelector<HTMLElement>('[data-testid="preview-pane"]');
    const container = pane?.querySelector<HTMLElement>("[data-language]");
    if (!pane || !container) {
      return false;
    }
    const lineElement = findLine(pane);
    if (!lineElement) {
      return false;
    }
    const lineRect = lineElement.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    return lineRect.top >= containerRect.top && lineRect.bottom <= containerRect.bottom;
  }, lineNumber);
}
