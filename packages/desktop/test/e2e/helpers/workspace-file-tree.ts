import { access, readFile } from "node:fs/promises";
import {
  TID_WORKSPACE_FILE_TREE_PANEL,
  TID_WORKSPACE_FILE_TREE_ROW,
  testId,
} from "@raspberrycode/shared/test-ids";
import { waitForTestIdByDom } from "#e2e/helpers/desktop-app";
import { openProjectFileTree } from "#e2e/helpers/project-sidebar";

/** 打开指定 workspace 的文件树面板并等待面板挂载。 */
export async function openWorkspaceFileTree(workspacePath: string) {
  await openProjectFileTree(workspacePath, {
    timeoutMsg: "没有找到工作区文件树入口",
  });
  await waitForTestIdByDom(TID_WORKSPACE_FILE_TREE_PANEL, {
    timeoutMsg: "文件树面板没有打开",
  });
}

export async function clickWorkspaceFileTreeRow(path: string) {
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

export async function waitForWorkspaceFileTreeRow(path: string) {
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

export async function openWorkspaceFileTreeRowContextMenu(path: string) {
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
export async function clickVisibleTestId(targetTestId: string, timeoutMsg: string) {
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

/** 行内输入：React 受控输入必须走原生 setter + input 事件，再派发 Enter。 */
export async function submitInlineInput(inputTestId: string, value: string) {
  const applied = await browser.execute(
    (currentTestId, nextValue) => {
      const input = document.querySelector<HTMLInputElement>(`[data-testid="${currentTestId}"]`);
      if (!input) {
        return false;
      }
      input.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, nextValue);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    },
    inputTestId,
    value,
  );
  if (!applied) {
    throw new Error("行内输入框不存在");
  }
  // 直接派发 keydown：WebDriver 键盘事件依赖焦点，菜单关闭后的焦点恢复可能抢走输入框焦点。
  const submitted = await browser.execute((currentTestId) => {
    const input = document.querySelector<HTMLInputElement>(`[data-testid="${currentTestId}"]`);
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
  }, inputTestId);
  if (!submitted) {
    throw new Error("行内输入框在提交前消失");
  }
}

export async function waitForPathExists(path: string, timeoutMsg: string) {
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

export async function waitForPathGone(path: string, timeoutMsg: string) {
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

export async function waitForFileContent(path: string, expected: string) {
  await browser.waitUntil(
    async () => {
      try {
        return (await readFile(path, "utf-8")) === expected;
      } catch {
        return false;
      }
    },
    { timeout: 15000, timeoutMsg: `文件内容不匹配: ${path}` },
  );
}

/**
 * E2E 没有 agent runtime，后台任务刷新会周期性收起右侧面板并卸载编辑器内容。
 * 需要持续操作编辑器时先确保面板展开。
 */
export async function ensureSidePaneExpanded() {
  const expanded = await browser.execute(() => {
    const toggle = document.querySelector<HTMLElement>('[data-testid="side-pane-toggle"]');
    const label = toggle?.getAttribute("aria-label") ?? "";
    if (label.includes("展开") || label.toLowerCase().includes("expand")) {
      toggle?.click();
      return false;
    }
    return true;
  });
  if (!expanded) {
    await browser.pause(500);
  }
}

/** 等待通用确认框完全卸载，避免退场动画期间点到旧按钮。 */
export async function waitForConfirmDialogClosed() {
  await browser.waitUntil(
    () =>
      browser.execute(
        () => !document.querySelector('[data-testid="confirm-dialog-cancel"]'),
      ),
    { timeout: 5000, timeoutMsg: "确认框没有关闭" },
  );
}

/** 点击右侧面板中标题匹配的 tab 的关闭按钮。 */
export async function clickSidePaneTabCloseButton(title: string) {
  await browser.waitUntil(
    () =>
      browser.execute((tabTitle) => {
        // tab 触发器没有稳定的 role=tab（Radix asChild 包裹后 role 不落 DOM），
        // 关闭按钮的 aria-label 形如「关闭 note.txt」，按标题匹配即可。
        const closeButton = Array.from(
          document.querySelectorAll<HTMLButtonElement>("button[aria-label]"),
        ).find((button) => (button.getAttribute("aria-label") ?? "").includes(tabTitle));
        if (!closeButton) {
          return false;
        }
        closeButton.click();
        return true;
      }, title),
    { timeout: 10000, timeoutMsg: `右侧面板没有可关闭的 tab: ${title}` },
  );
}

/** 等待右侧面板中标题匹配的 tab 消失。 */
export async function waitForSidePaneTabGone(title: string) {
  await browser.waitUntil(
    () =>
      browser.execute((tabTitle) => {
        return !Array.from(document.querySelectorAll<HTMLButtonElement>("button[aria-label]")).some(
          (button) => (button.getAttribute("aria-label") ?? "").includes(tabTitle),
        );
      }, title),
    { timeout: 10000, timeoutMsg: `右侧面板 tab 没有关闭: ${title}` },
  );
}
