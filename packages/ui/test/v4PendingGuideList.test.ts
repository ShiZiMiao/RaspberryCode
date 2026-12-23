// @vitest-environment jsdom

import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { QueueItem } from "@raspberrycode/shared/raspberrycode-protocol-v4";
import { RaspberryCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { ConversationQueuePanel } from "@/v4/ConversationQueuePanel.js";

vi.mock("@/ControlHintTooltip.js", async () => {
  const React = await import("react");
  return {
    ControlHintTooltip: ({ children }: { children: ReactNode }) =>
      React.createElement(React.Fragment, null, children),
  };
});

const guide: QueueItem = {
  sourceCommandId: "command-guide",
  queueItemId: "guide-1",
  clientId: "desktop",
  kind: "sendText",
  text: "请先检查这里",
  attachments: [],
  delivery: { requested: "guide", admitted: "guide" },
  order: { admissionSeq: 1, queuePosition: 0 },
  steer: { state: "steering" },
  dispatch: { state: "queued" },
  admittedAt: 100,
};

describe("ConversationQueuePanel pending guide", () => {
  it("在底部队列面板显示待引导项与等待引导提示", () => {
    const markup = renderToStaticMarkup(
      createElement(
        RaspberryCodeIntlProvider,
        { initialLocale: "zh-CN" },
        createElement(ConversationQueuePanel, {
          queue: { autoDrain: true, items: [guide] },
          followupMode: "queue",
          onRequeueItem: vi.fn(),
          onSendNow: vi.fn(),
          onEditItem: vi.fn(),
          onDeleteItem: vi.fn(),
        }),
      ),
    );

    expect(markup).toContain("请先检查这里");
    expect(markup).toContain("等待引导当前任务…");
    expect(markup).toContain("撤销引导");
    expect(markup).toContain("立即");
    expect(markup).toContain("编辑");
    expect(markup).toContain("移除待发送消息");
  });

  it("默认 guide 模式下待引导项显示入队，队列项仍显示引导", () => {
    const queued: QueueItem = {
      ...guide,
      sourceCommandId: "command-queue",
      queueItemId: "queue-1",
      text: "排队消息",
      delivery: { requested: "queue", admitted: "queue" },
      steer: { state: "notRequested" },
    };
    const markup = renderToStaticMarkup(
      createElement(
        RaspberryCodeIntlProvider,
        { initialLocale: "zh-CN" },
        createElement(ConversationQueuePanel, {
          queue: { autoDrain: true, items: [guide, queued] },
          followupMode: "guide",
          canGuide: true,
          onGuideItem: vi.fn(),
          onRequeueItem: vi.fn(),
          onSendNow: vi.fn(),
          onEditItem: vi.fn(),
          onDeleteItem: vi.fn(),
        }),
      ),
    );

    expect(markup).toContain("入队");
    expect(markup).toContain("引导");
    expect(markup).toContain('data-testid="v4-queue-item-guide-queue-1"');
  });
});
