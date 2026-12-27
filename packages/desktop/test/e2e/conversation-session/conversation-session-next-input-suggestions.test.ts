// 下一步输入预测（spec：specs/next-input-suggestions.md）GUI 候选。
// 覆盖：回复结束后出现建议条、添加到对话框（追加）、点击直接发送、设置开关持久化。
import {
  TID_SETTINGS_NEXT_INPUT_PREDICTION_SWITCH,
  TID_SETTINGS_PAGE,
  TID_SETTINGS_SECTION_NAV,
  TID_TASK_SETTINGS_BUTTON,
  TID_V4_NEXT_INPUT_SUGGESTION,
  TID_V4_NEXT_INPUT_SUGGESTION_ADD,
  TID_V4_NEXT_INPUT_SUGGESTION_DISMISS,
  TID_V4_NEXT_INPUT_SUGGESTION_MORE,
  TID_V4_NEXT_INPUT_SUGGESTIONS,
  testId,
} from "@raspberrycode/shared/test-ids";
import { clearAppData, clickTestIdByDom, readSettings } from "../helpers/desktop-app.js";
import {
  getV4ConversationState,
  getV4Messages,
  prepareV4ConversationE2E,
  sendV4Prompt,
  waitForV4ComposerText,
  waitForV4ConversationState,
  waitForV4Pane,
  waitForV4UserMessageContaining,
} from "#e2e/helpers/v4-conversation";

const RUN_MARKER = `E2E_NEXT_INPUT_${Date.now()}`;
const FIRST_PROMPT = `E2E_NEXT_INPUT_PROMPT_ONE_${RUN_MARKER}`;
const SECOND_PROMPT = `E2E_NEXT_INPUT_PROMPT_TWO_${RUN_MARKER}`;
const FIRST_REPLY = "NEXT_INPUT_REPLY_ONE";
const SECOND_REPLY = "NEXT_INPUT_REPLY_TWO";
const THIRD_REPLY = "NEXT_INPUT_REPLY_THREE";
const SUGGESTION_ONE = "E2E_NEXT_INPUT_ONE";

// 冷启动首次 session/create 需要 seed 官方插件缓存，慢机器上可能超过 100s；
// 发送后必须等首条 user 消息真正落盘，不能因 composer 未清空就重发（会撞上运行态禁用发送）。
const COLD_START_SEND_TIMEOUT = 180_000;

async function sendPromptAndWaitForUserMessage(prompt: string) {
  await sendV4Prompt(prompt);
  await waitForV4UserMessageContaining(prompt, COLD_START_SEND_TIMEOUT);
}

async function waitForAssistantAfterUser(
  userText: string,
  assistantText: string,
  timeout = 180_000,
) {
  await browser.waitUntil(
    async () => {
      const messages = await getV4Messages();
      const userIndex = messages.findLastIndex(
        (message) => message.role === "user" && message.text.includes(userText),
      );
      if (userIndex < 0) return false;
      return messages
        .slice(userIndex + 1)
        .some((message) => message.role === "assistant" && message.text.includes(assistantText));
    },
    { timeout, timeoutMsg: `v4 assistant 消息中没有出现: ${assistantText}` },
  );
}

async function waitForV4TurnIdle(timeout = 120_000) {
  // 空闲时 taskStore.runtimeStatus 可能为 null（尚未写入或已清理），不能只认字面量 "idle"。
  const isIdle = (state: Awaited<ReturnType<typeof getV4ConversationState>>) =>
    state.state === "idle" &&
    state.runtimeStatus !== "streaming" &&
    state.queueCount === 0 &&
    state.activeInputId === null;
  await waitForV4Pane((snapshot) => !snapshot.canStop, "会话仍在运行", timeout);
  await waitForV4ConversationState(isIdle, "会话没有回到 idle", timeout);
  // 冷启动 recovery 下 canStop/idle 可能短暂抖动；稳定窗口后再次确认。
  await new Promise((resolve) => setTimeout(resolve, 2000));
  await waitForV4Pane((snapshot) => !snapshot.canStop, "会话在稳定窗口内重新进入运行态", timeout);
  await waitForV4ConversationState(isIdle, "会话在稳定窗口内没有保持 idle", timeout);
}

describe("下一步输入预测建议条", () => {
  after(async () => {
    await browser.electron.restoreAllMocks();
    await clearAppData();
  });

  it("回复结束后展示建议条，可添加到对话框或直接发送，设置开关持久化", async function () {
    this.timeout(600_000);
    await prepareV4ConversationE2E();

    // 预测需要 ≥2 轮真实用户输入。
    await sendPromptAndWaitForUserMessage(FIRST_PROMPT);
    await waitForAssistantAfterUser(FIRST_PROMPT, FIRST_REPLY);
    await waitForV4TurnIdle();
    await sendPromptAndWaitForUserMessage(SECOND_PROMPT);
    await waitForAssistantAfterUser(SECOND_PROMPT, SECOND_REPLY);
    await waitForV4TurnIdle();

    const collapsed = await waitForNextInputSuggestions();
    expect(collapsed).toEqual([SUGGESTION_ONE]);

    // 默认只展示 1 条；点击「更多建议」后展开到 3 条并纵向排列。
    await clickTestIdByDom(TID_V4_NEXT_INPUT_SUGGESTION_MORE, {
      timeout: 15_000,
      timeoutMsg: "建议条没有出现「更多建议」按钮",
    });
    const suggestions = await waitForNextInputSuggestions(3);
    expect(suggestions.length).toBe(3);
    expect(suggestions[0]).toBe(SUGGESTION_ONE);

    const boxes = (await browser.execute(
      (containerTestId, chipTestId) => {
        const container = document.querySelector<HTMLElement>(`[data-testid="${containerTestId}"]`);
        if (!container) return [];
        return Array.from(
          container.querySelectorAll<HTMLElement>(`[data-testid^="${chipTestId}-"]`),
        )
          .filter((element) => {
            const id = element.getAttribute("data-testid") ?? "";
            return id.startsWith(`${chipTestId}-`) && /^\d+$/.test(id.slice(chipTestId.length + 1));
          })
          .map((element) => {
            const rect = element.getBoundingClientRect();
            return { top: Math.round(rect.top), left: Math.round(rect.left) };
          });
      },
      TID_V4_NEXT_INPUT_SUGGESTIONS,
      TID_V4_NEXT_INPUT_SUGGESTION,
    )) as Array<{ top: number; left: number }>;
    expect(boxes.length).toBe(suggestions.length);
    const first = boxes[0];
    if (!first) throw new Error("建议条没有渲染");
    for (let index = 1; index < boxes.length; index += 1) {
      const previous = boxes[index - 1];
      const current = boxes[index];
      if (!previous || !current) throw new Error("建议条布局数据缺失");
      expect(current.top).toBeGreaterThan(previous.top);
      expect(current.left).toBe(first.left);
    }

    // 添加到对话框：追加而不是覆盖。
    await clickTestIdByDom(testId(TID_V4_NEXT_INPUT_SUGGESTION_ADD, "0"), {
      timeout: 15_000,
      timeoutMsg: "建议条没有出现「添加到对话框」按钮",
    });
    await waitForV4ComposerText(SUGGESTION_ONE, "建议没有追加到输入框");

    // 点击建议条直接发送；运行态下建议条消失。
    await clickTestIdByDom(testId(TID_V4_NEXT_INPUT_SUGGESTION, "0"), {
      timeout: 15_000,
      timeoutMsg: "建议条不可点击",
    });
    await waitForV4UserMessageContaining(SUGGESTION_ONE, COLD_START_SEND_TIMEOUT);
    await waitForNextInputSuggestionsGone();

    // 第三轮回复后再次出现建议；点击「忽略」后消失。
    await waitForAssistantAfterUser(SUGGESTION_ONE, THIRD_REPLY);
    await waitForV4TurnIdle();
    await waitForNextInputSuggestions();
    await clickTestIdByDom(TID_V4_NEXT_INPUT_SUGGESTION_DISMISS, {
      timeout: 15_000,
      timeoutMsg: "建议条没有出现「忽略」按钮",
    });
    await waitForNextInputSuggestionsGone();

    // 设置开关：默认开启，关闭后持久化为 false，再开启恢复 true。
    await openGeneralSettings();
    expect(await readNextInputPredictionSwitch()).toBe(true);
    await clickTestIdByDom(TID_SETTINGS_NEXT_INPUT_PREDICTION_SWITCH, {
      timeout: 15_000,
      timeoutMsg: "下一步输入预测开关不可点击",
    });
    await browser.waitUntil(
      async () => (await readSettings()).nextInputPredictionEnabled === false,
      { timeout: 15_000, timeoutMsg: "下一步输入预测设置没有持久化为 false" },
    );
    await clickTestIdByDom(TID_SETTINGS_NEXT_INPUT_PREDICTION_SWITCH, {
      timeout: 15_000,
      timeoutMsg: "下一步输入预测开关不可点击",
    });
    await browser.waitUntil(
      async () => (await readSettings()).nextInputPredictionEnabled === true,
      { timeout: 15_000, timeoutMsg: "下一步输入预测设置没有恢复为 true" },
    );
  });
});

async function waitForNextInputSuggestions(minCount = 1): Promise<string[]> {
  let latest: string[] = [];
  await browser.waitUntil(
    async () => {
      latest = await readNextInputSuggestions();
      return latest.length >= minCount;
    },
    { timeout: 120_000, timeoutMsg: "下一步输入预测建议条没有出现" },
  );
  return latest;
}

async function readNextInputSuggestions(): Promise<string[]> {
  return (await browser.execute(
    (containerTestId, chipTestId) => {
      const container = document.querySelector<HTMLElement>(`[data-testid="${containerTestId}"]`);
      if (!container) return [];
      return Array.from(container.querySelectorAll<HTMLElement>(`[data-testid^="${chipTestId}-"]`))
        .filter((element) => {
          const id = element.getAttribute("data-testid") ?? "";
          return id.startsWith(`${chipTestId}-`) && /^\d+$/.test(id.slice(chipTestId.length + 1));
        })
        .map((element) => (element.textContent ?? "").trim());
    },
    TID_V4_NEXT_INPUT_SUGGESTIONS,
    TID_V4_NEXT_INPUT_SUGGESTION,
  )) as string[];
}

async function waitForNextInputSuggestionsGone(): Promise<void> {
  await browser.waitUntil(
    async () =>
      (await browser.execute(
        (containerTestId) => !document.querySelector(`[data-testid="${containerTestId}"]`),
        TID_V4_NEXT_INPUT_SUGGESTIONS,
      )) as boolean,
    { timeout: 10_000, timeoutMsg: "发送建议后建议条没有消失" },
  );
}

async function openGeneralSettings(): Promise<void> {
  await clickTestIdByDom(TID_TASK_SETTINGS_BUTTON, {
    timeout: 15_000,
    timeoutMsg: "没有找到设置入口按钮",
  });
  await browser.waitUntil(
    async () =>
      browser.execute(
        (settingsPageTestId) =>
          Boolean(document.querySelector(`[data-testid="${settingsPageTestId}"]`)),
        TID_SETTINGS_PAGE,
      ),
    { timeout: 15_000, timeoutMsg: "设置页没有打开" },
  );
  await clickTestIdByDom(testId(TID_SETTINGS_SECTION_NAV, "general"), {
    timeout: 15_000,
    timeoutMsg: "设置页没有常规分区入口",
  });
  await browser.waitUntil(async () => (await readNextInputPredictionSwitch()) !== null, {
    timeout: 15_000,
    timeoutMsg: "常规设置没有下一步输入预测开关",
  });
}

function readNextInputPredictionSwitch(): Promise<boolean | null> {
  return browser.execute((switchTestId) => {
    const control = document.querySelector<HTMLElement>(`[data-testid="${switchTestId}"]`);
    if (!control) return null;
    return (
      control.getAttribute("aria-checked") === "true" ||
      control.getAttribute("data-state") === "checked"
    );
  }, TID_SETTINGS_NEXT_INPUT_PREDICTION_SWITCH);
}
