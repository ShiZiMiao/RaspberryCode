import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PlatformChannels, type HostCuaOperationStateResponse } from "@raspberrycode/shared";
import { DEFAULT_WORKSPACE, clearAppData } from "#e2e/helpers/desktop-app";
import { prepareV4ConversationE2E } from "#e2e/helpers/v4-conversation";

const PREVIEW_TAB_SELECTOR = '[data-side-pane-tab-id="cua-preview"]';
const PREVIEW_PANE_SELECTOR = '[data-testid="cua-preview-pane"]';

/** 1×1 PNG：只用于证明预览帧被读取并渲染，不校验画面内容。 */
const PREVIEW_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function previewFramePath(): string {
  return (
    process.env.RASPBERRYCODE_CUA_PREVIEW_PATH?.trim() ||
    join(tmpdir(), "raspberrycode-cua-preview.png")
  );
}

/**
 * 从 main 进程向所有窗口投递 CUA 操作状态。
 *
 * 本 spec 覆盖 renderer 的自动打开、帧渲染、结束保留与手动关闭；
 * Host → main 的 isolatedDesktop 透传由 bootstrap/tracker 单测覆盖。
 */
async function sendCuaOperationState(
  event: Omit<HostCuaOperationStateResponse, "type">,
): Promise<void> {
  const deliveredCount = (await browser.electron.execute(
    (electron, channel, payload) => {
      const windows = electron.BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed());
      for (const win of windows) win.webContents.send(channel as string, payload);
      return windows.length;
    },
    PlatformChannels.CuaOperationState,
    { type: "cua-operation-state", ...event },
  )) as unknown as number;
  if (!deliveredCount) throw new Error("主进程没有可投递 CUA 状态事件的窗口");
}

describe("CUA 独立桌面预览标签页", () => {
  before(async function () {
    // 冷启动要等 workspace presentation 与草稿就绪，默认 2 分钟预算不够。
    this.timeout(300_000);
    await prepareV4ConversationE2E({ skipProvider: true });
  });

  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
  });

  it("isolatedDesktop=true 时自动打开预览标签页，结束后保留最后一帧并可手动关闭", async function () {
    this.timeout(300_000);
    writeFileSync(previewFramePath(), Buffer.from(PREVIEW_PNG_BASE64, "base64"));

    await sendCuaOperationState({
      active: true,
      sessionId: "sess-e2e-cua-preview",
      turnId: "turn-e2e-cua-preview",
      workspacePath: DEFAULT_WORKSPACE,
      isolatedDesktop: true,
    });

    const tab = await $(PREVIEW_TAB_SELECTOR);
    await tab.waitForDisplayed({ timeout: 15_000 });
    const pane = await $(PREVIEW_PANE_SELECTOR);
    await pane.waitForDisplayed({ timeout: 15_000 });
    expect(await pane.getAttribute("data-status")).toBe("active");

    // 预览帧由 renderer 每 500ms 轮询 main 读取；等待 <img> 出现。
    await browser.waitUntil(
      async () => {
        const image = await pane.$("img");
        return image.isExisting();
      },
      { timeout: 15_000, timeoutMsg: "预览帧没有渲染到 <img>" },
    );

    await sendCuaOperationState({
      active: false,
      sessionId: "sess-e2e-cua-preview",
      turnId: "turn-e2e-cua-preview",
      workspacePath: DEFAULT_WORKSPACE,
      isolatedDesktop: true,
    });

    await browser.waitUntil(
      async () => (await pane.getAttribute("data-status")) === "ended",
      { timeout: 15_000, timeoutMsg: "任务结束后预览状态没有变成 ended" },
    );
    expect(await (await pane.$("img")).isExisting()).toBe(true);

    const closeButton = await tab.$('button[aria-label*="关闭"]');
    await closeButton.click();
    await browser.waitUntil(
      async () => !(await $(PREVIEW_TAB_SELECTOR).isExisting()),
      { timeout: 15_000, timeoutMsg: "预览标签页没有关闭" },
    );
    expect(await $(PREVIEW_PANE_SELECTOR).isExisting()).toBe(false);
  });

  it("普通桌面操作（无 isolatedDesktop）不打开预览标签页", async () => {
    await sendCuaOperationState({
      active: true,
      sessionId: "sess-e2e-cua-normal",
      turnId: "turn-e2e-cua-normal",
      workspacePath: DEFAULT_WORKSPACE,
    });

    // 事件是单向 IPC；给足 renderer 处理时间后确认没有预览入口。
    await browser.pause(1_500);
    expect(await $(PREVIEW_TAB_SELECTOR).isExisting()).toBe(false);
    expect(await $(PREVIEW_PANE_SELECTOR).isExisting()).toBe(false);
  });
});
