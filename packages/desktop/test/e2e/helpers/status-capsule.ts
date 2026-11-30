/**
 * 状态面板入口。
 *
 * 旧统一胶囊（`data-status-capsule`）已重构为 `chat-summary-panel` 分区面板：
 * 面板有 mini / auto / panel 三种形态。mini 只渲染摘要胶囊（分区不在 DOM）；
 * auto 在窄容器下同样只显示胶囊，分区虽在 DOM 但被 CSS 隐藏。helper 名称保留，
 * 供既有用例继续表达「打开状态面板并确保目标分区可见」。
 */
const SECTION_BY_KIND = {
  activity: "agent",
  git: "environment",
  goal: "goal",
  todo: "plan",
} as const;

type StatusSectionKind = "environment" | "goal" | "sessionPlans" | "plan" | "terminal" | "workflow" | "agent";

function resolvePanel(paneId: string) {
  return $(
    `[data-testid="v4-session-pane-${paneId}"] [data-testid="chat-summary-panel"]`,
  );
}

/** 确保面板处于 panel 形态（分区内容可见）；mini 与窄容器 auto 只显示摘要胶囊。 */
export async function openStatusPanel(timeout = 30000, paneId = "workspace-main"): Promise<void> {
  const panel = resolvePanel(paneId);
  await panel.waitForDisplayed({ timeout });
  const anyTrigger = await panel.$("[data-status-section-trigger]");
  if ((await anyTrigger.isExisting()) && (await anyTrigger.isDisplayed())) return;
  const expand = await panel.$("[data-summary-panel-expand]");
  if (!(await expand.isExisting())) return;
  await expand.waitForClickable({ timeout });
  await expand.click();
  await browser.waitUntil(
    async () => (await panel.getAttribute("data-state")) === "expanded",
    { timeout, timeoutMsg: "状态面板没有展开" },
  );
}

/** 展开指定分区；分区当前没有内容时直接返回。 */
export async function openStatusSection(
  section: StatusSectionKind,
  timeout = 30000,
  paneId = "workspace-main",
): Promise<void> {
  await openStatusPanel(timeout, paneId);
  const panel = resolvePanel(paneId);
  const trigger = await panel.$(`[data-status-section-trigger="${section}"]`);
  if (!(await trigger.isExisting())) return;
  if (!(await trigger.isDisplayed())) {
    const expand = await panel.$("[data-summary-panel-expand]");
    if (await expand.isExisting()) {
      await expand.waitForClickable({ timeout });
      await expand.click();
    }
    await browser.waitUntil(() => trigger.isDisplayed(), {
      timeout,
      timeoutMsg: `状态面板分区没有显示（${section}）`,
    });
  }
  if ((await trigger.getAttribute("aria-expanded")) !== "true") {
    await trigger.click();
  }
  await browser.waitUntil(
    async () => (await trigger.getAttribute("aria-expanded")) === "true",
    { timeout, timeoutMsg: `状态面板分区没有展开（${section}）` },
  );
}

export async function openStatusCapsule(
  kind: "goal" | "todo" | "git" | "activity",
  timeout = 30000,
  paneId = "workspace-main",
): Promise<void> {
  await openStatusSection(SECTION_BY_KIND[kind], timeout, paneId);
}
