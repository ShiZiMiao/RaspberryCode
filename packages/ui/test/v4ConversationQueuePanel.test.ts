// @vitest-environment jsdom

import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { QueueItem, QueueState } from "@raspberrycode/shared/raspberrycode-protocol-v4";
import {
  ConversationQueuePanel,
  resolveV4QueueReorderAnchor,
} from "@/v4/ConversationQueuePanel.js";
import { RaspberryCodeIntlProvider } from "@/i18n/IntlProvider.js";

vi.mock("@/ControlHintTooltip.js", async () => {
  const React = await import("react");
  return {
    ControlHintTooltip: ({ children }: { children: ReactNode }) =>
      React.createElement(React.Fragment, null, children),
  };
});

function queueState(): QueueState {
  return {
    autoDrain: true,
    items: [
      {
        queueItemId: "q-1",
        kind: "sendText",
        text: "第一条问题",
        sourceCommandId: "cmd-1",
        clientId: "cli",
        attachments: [],
        delivery: { requested: "queue", admitted: "queue" },
        order: { admissionSeq: 1, queuePosition: 0 },
        steer: { state: "notRequested" },
        dispatch: { state: "queued" },
        admittedAt: 1,
      },
      {
        queueItemId: "q-2",
        kind: "sendText",
        text: "第二条问题",
        sourceCommandId: "cmd-2",
        clientId: "cli",
        attachments: [],
        delivery: { requested: "queue", admitted: "queue" },
        order: { admissionSeq: 2, queuePosition: 1 },
        steer: { state: "notRequested" },
        dispatch: { state: "queued" },
        admittedAt: 2,
      },
    ],
  };
}

function renderPanel(): string {
  return renderToStaticMarkup(
    createElement(
      RaspberryCodeIntlProvider,
      { initialLocale: "zh-CN" },
      createElement(ConversationQueuePanel, {
        queue: queueState(),
        onDeleteItem: vi.fn(),
        onEditItem: vi.fn(),
        onSendNow: vi.fn(),
        onMoveItem: vi.fn(),
      }),
    ),
  );
}

describe("ConversationQueuePanel", () => {
  it("shows queued attachment names alongside the sender", () => {
    const queue = queueState();
    queue.items[0]!.attachments = [
      { ref: "attachment:test", fileName: "requirements.pdf", mime: "application/pdf", bytes: 100 },
    ];
    const html = renderToStaticMarkup(
      createElement(
        RaspberryCodeIntlProvider,
        { initialLocale: "zh-CN" },
        createElement(ConversationQueuePanel, { queue }),
      ),
    );
    expect(html).toContain("requirements.pdf");
  });

  it("renders v4 queue with icon actions and drag handles", () => {
    const html = renderPanel();

    expect(html).toContain('data-testid="v4-queue"');
    expect(html).toContain('data-queue-item-id="q-1"');
    expect(html).toContain('data-queue-item-id="q-2"');
    expect(html).toContain('data-v4-queue-drag-handle="true"');
    expect(html).toContain("backdrop-blur-md");
    expect(html).toContain(">立即<");
    expect(html).not.toContain(">立即发送<");
    expect(html).not.toContain(">上移<");
  });

  it("renders stop-specific paused banner and resume action", () => {
    const queue = { ...queueState(), autoDrain: false, pauseReason: "stopped" as const };
    const html = renderToStaticMarkup(
      createElement(
        RaspberryCodeIntlProvider,
        { initialLocale: "zh-CN" },
        createElement(ConversationQueuePanel, {
          queue,
          onResume: vi.fn(),
        }),
      ),
    );

    expect(html).toContain('data-testid="v4-queue-paused-banner"');
    expect(html).toContain("由于你中断了当前响应，队列已暂停");
    expect(html).toContain('data-testid="v4-queue-resume"');
    expect(html).toContain(">继续<");
  });

  it("uses authoritative dispatch to lock reserved/promoting item actions", () => {
    const queue = queueState();
    queue.items[0] = {
      ...queue.items[0]!,
      dispatch: { state: "reserved", reservationId: "send-now-1" },
    };
    const html = renderToStaticMarkup(
      createElement(
        RaspberryCodeIntlProvider,
        { initialLocale: "zh-CN" },
        createElement(ConversationQueuePanel, {
          queue,
          onDeleteItem: vi.fn(),
          onEditItem: vi.fn(),
          onSendNow: vi.fn(),
          onMoveItem: vi.fn(),
        }),
      ),
    );

    expect(html).toContain('data-dispatch-state="reserved"');
    expect(html).toContain('data-dispatch-state="queued"');
    expect(html).toContain("disabled");
  });

  it("queue edit 只触发撤回动作，并在 ACK 期间锁定目标行", () => {
    const html = renderToStaticMarkup(
      createElement(
        RaspberryCodeIntlProvider,
        { initialLocale: "zh-CN" },
        createElement(ConversationQueuePanel, {
          queue: queueState(),
          onDeleteItem: vi.fn(),
          onEditItem: vi.fn(),
          onSendNow: vi.fn(),
          onMoveItem: vi.fn(),
          pendingEditQueueItemId: "q-1",
        }),
      ),
    );

    expect(html).toContain('data-edit-pending="true"');
    expect(html).toContain('data-edit-pending="false"');
    expect(html).not.toContain("v4-queue-item-edit-input");
  });

  it("renders compact as a maintenance item with the shared immediate label and no edit action", () => {
    const queue = queueState();
    queue.items = [
      {
        ...queue.items[0]!,
        queueItemId: "q-compact",
        kind: "compact",
        text: "/compact",
        attachments: [],
      },
    ];
    const html = renderToStaticMarkup(
      createElement(
        RaspberryCodeIntlProvider,
        { initialLocale: "zh-CN" },
        createElement(ConversationQueuePanel, {
          queue,
          onDeleteItem: vi.fn(),
          onEditItem: vi.fn(),
          onSendNow: vi.fn(),
          onMoveItem: vi.fn(),
        }),
      ),
    );

    expect(html).toContain("/compact");
    expect(html).toContain(">立即<");
    expect(html).not.toContain("立即执行");
    expect(html).not.toContain("lucide-minimize-2");
    expect(html).not.toContain('aria-label="编辑"');
  });

  it("converts drag targets into CLI beforeQueueItemId anchors", () => {
    const items = [
      ...queueState().items,
      {
        queueItemId: "q-3",
        kind: "sendText" as const,
        text: "第三条问题",
        sourceCommandId: "cmd-3",
        clientId: "cli",
        attachments: [],
        delivery: { requested: "queue" as const, admitted: "queue" as const },
        order: { admissionSeq: 3, queuePosition: 2 },
        steer: { state: "notRequested" as const },
        dispatch: { state: "queued" as const },
        admittedAt: 3,
      },
      {
        queueItemId: "q-4",
        kind: "sendText" as const,
        text: "第四条问题",
        sourceCommandId: "cmd-4",
        clientId: "cli",
        attachments: [],
        delivery: { requested: "queue" as const, admitted: "queue" as const },
        order: { admissionSeq: 4, queuePosition: 3 },
        steer: { state: "notRequested" as const },
        dispatch: { state: "queued" as const },
        admittedAt: 4,
      },
    ];

    expect(resolveV4QueueReorderAnchor(items, "q-3", "q-1")).toEqual({
      beforeQueueItemId: "q-1",
      queueItemId: "q-3",
    });
    expect(resolveV4QueueReorderAnchor(items, "q-1", "q-3")).toEqual({
      beforeQueueItemId: "q-4",
      queueItemId: "q-1",
    });
    expect(resolveV4QueueReorderAnchor(items, "q-1", "q-4")).toEqual({
      beforeQueueItemId: null,
      queueItemId: "q-1",
    });
    expect(resolveV4QueueReorderAnchor(items, "q-2", "q-2")).toBeNull();
    expect(resolveV4QueueReorderAnchor(items, "missing", "q-2")).toBeNull();
    expect(resolveV4QueueReorderAnchor(items, "q-2", "missing")).toBeNull();
  });
});

it("renders standard references without leaking the wire encoding into queue text", () => {
  const queue = queueState();
  queue.items[0]!.text =
    'Review\n\n# userselect:\n```userselect\n[{"text":"quoted original"}]\n```';
  const html = renderToStaticMarkup(
    createElement(
      RaspberryCodeIntlProvider,
      { initialLocale: "en-US" },
      createElement(ConversationQueuePanel, { queue }),
    ),
  );
  expect(html).toContain("data-conversation-selection-reference-count");
  expect(html).not.toContain("# userselect:");
});

const MATRIX_ITEM_ID = "matrix-item";

function matrixItem(overrides: Partial<QueueItem> = {}): QueueItem {
  return {
    queueItemId: MATRIX_ITEM_ID,
    kind: "sendText",
    text: "消息",
    sourceCommandId: "cmd-matrix",
    clientId: "cli",
    attachments: [],
    delivery: { requested: "queue", admitted: "queue" },
    order: { admissionSeq: 1, queuePosition: 0 },
    steer: { state: "notRequested" },
    dispatch: { state: "queued" },
    admittedAt: 1,
    ...overrides,
  };
}

interface MatrixRenderOptions {
  item: QueueItem;
  followupMode?: "queue" | "guide";
  canGuide?: boolean;
  autoDrain?: boolean;
  pauseReason?: QueueState["pauseReason"];
  editPending?: boolean;
  editorId?: string;
  activeEditQueueItemId?: string | null;
  activeEditLockConfirmed?: boolean;
  omitCallbacks?: readonly string[];
}

function renderMatrixPanel(options: MatrixRenderOptions): HTMLElement {
  const omitted = new Set(options.omitCallbacks ?? []);
  const html = renderToStaticMarkup(
    createElement(
      RaspberryCodeIntlProvider,
      { initialLocale: "zh-CN" },
      createElement(ConversationQueuePanel, {
        queue: {
          autoDrain: options.autoDrain ?? true,
          ...(options.pauseReason ? { pauseReason: options.pauseReason } : {}),
          items: [options.item],
        },
        followupMode: options.followupMode ?? "queue",
        canGuide: options.canGuide ?? true,
        pendingEditQueueItemId: options.editPending ? options.item.queueItemId : null,
        editorId: options.editorId ?? "editor-1",
        activeEditQueueItemId: options.activeEditQueueItemId ?? null,
        activeEditLockConfirmed: options.activeEditLockConfirmed ?? false,
        onDeleteItem: omitted.has("onDeleteItem") ? undefined : vi.fn(),
        onEditItem: omitted.has("onEditItem") ? undefined : vi.fn(),
        onSendNow: omitted.has("onSendNow") ? undefined : vi.fn(),
        onGuideItem: omitted.has("onGuideItem") ? undefined : vi.fn(),
        onRequeueItem: omitted.has("onRequeueItem") ? undefined : vi.fn(),
        onMoveItem: omitted.has("onMoveItem") ? undefined : vi.fn(),
        onResume: omitted.has("onResume") ? undefined : vi.fn(),
        onReleaseEditLock: omitted.has("onReleaseEditLock") ? undefined : vi.fn(),
        onFocusEditInComposer: omitted.has("onFocusEditInComposer") ? undefined : vi.fn(),
      }),
    ),
  );
  const container = document.createElement("div");
  container.innerHTML = html;
  return container;
}

function queryTestId(container: HTMLElement, testId: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
}

describe("ConversationQueuePanel button matrix", () => {
  it("delivery × followupMode × canGuide × kind × attachments × editLock 的按钮可见性与标签", () => {
    const failures: string[] = [];
    const deliveries = ["queue", "guide"] as const;
    const followupModes = ["queue", "guide"] as const;
    const canGuides = [true, false] as const;
    const kinds = ["sendText", "compact", "sendGoalCommand"] as const;
    const attachmentStates = [false, true] as const;
    const editLockOwners = ["none", "self", "other"] as const;

    for (const delivery of deliveries) {
      for (const followupMode of followupModes) {
        for (const canGuide of canGuides) {
          for (const kind of kinds) {
            for (const hasAttachments of attachmentStates) {
              for (const editLockOwner of editLockOwners) {
                const label = `delivery=${delivery} followupMode=${followupMode} canGuide=${canGuide} kind=${kind} attachments=${hasAttachments} editLock=${editLockOwner}`;
                const item = matrixItem({
                  kind,
                  text:
                    kind === "compact"
                      ? "/compact"
                      : kind === "sendGoalCommand"
                        ? "/goal test"
                        : "消息",
                  attachments: hasAttachments
                    ? [
                        {
                          ref: "attachment:test",
                          fileName: "a.pdf",
                          mime: "application/pdf",
                          bytes: 1,
                        },
                      ]
                    : [],
                  delivery:
                    delivery === "guide"
                      ? { requested: "guide", admitted: "guide" }
                      : { requested: "queue", admitted: "queue" },
                  steer: delivery === "guide" ? { state: "steering" } : { state: "notRequested" },
                  ...(editLockOwner === "none"
                    ? {}
                    : {
                        editLock: {
                          editorId: editLockOwner === "self" ? "editor-1" : "editor-2",
                          clientId: "desktop",
                        },
                      }),
                });
                const container = renderMatrixPanel({
                  item,
                  followupMode,
                  canGuide,
                  editorId: "editor-1",
                  activeEditQueueItemId: editLockOwner === "self" ? item.queueItemId : null,
                  activeEditLockConfirmed: editLockOwner === "self",
                });

                const isGuide = delivery === "guide";
                const isCompact = kind === "compact";
                const editLocked = editLockOwner !== "none";
                const rowLocked = editLocked;
                const guideVisible =
                  !isGuide && canGuide && !editLocked && kind === "sendText" && !hasAttachments;
                const requeueVisible = isGuide && !editLocked;
                const sendNowVisible = !editLocked;
                const editVisible = !isCompact && !editLocked;
                const deleteVisible = !editLocked;
                const editLockVisible = editLocked;
                const releaseEditVisible = editLockOwner === "other";

                const check = (name: string, actual: boolean, expected: boolean) => {
                  if (actual !== expected) {
                    failures.push(`${label} ${name}: expected ${expected}, got ${actual}`);
                  }
                };
                check(
                  "guide",
                  queryTestId(container, `v4-queue-item-guide-${item.queueItemId}`) !== null,
                  guideVisible,
                );
                check(
                  "requeue",
                  queryTestId(container, `v4-pending-guide-requeue-${item.queueItemId}`) !== null,
                  requeueVisible,
                );
                check(
                  "sendNow",
                  queryTestId(container, `v4-queue-item-send-now-${item.queueItemId}`) !== null,
                  sendNowVisible,
                );
                check(
                  "edit",
                  queryTestId(container, `v4-queue-item-edit-${item.queueItemId}`) !== null,
                  editVisible,
                );
                check(
                  "delete",
                  queryTestId(container, `v4-queue-item-delete-${item.queueItemId}`) !== null,
                  deleteVisible,
                );
                check(
                  "editLock",
                  queryTestId(container, `v4-queue-item-edit-lock-${item.queueItemId}`) !== null,
                  editLockVisible,
                );
                check(
                  "releaseEdit",
                  queryTestId(container, `v4-queue-item-release-edit-${item.queueItemId}`) !== null,
                  releaseEditVisible,
                );

                if (requeueVisible) {
                  const requeue = queryTestId(
                    container,
                    `v4-pending-guide-requeue-${item.queueItemId}`,
                  );
                  const expectedLabel = followupMode === "guide" ? "入队" : "撤销引导";
                  if (!requeue?.textContent?.includes(expectedLabel)) {
                    failures.push(
                      `${label} requeue label: expected ${expectedLabel}, got ${requeue?.textContent}`,
                    );
                  }
                }
                if (guideVisible) {
                  const guide = queryTestId(container, `v4-queue-item-guide-${item.queueItemId}`);
                  if (!guide?.textContent?.includes("引导")) {
                    failures.push(`${label} guide label: expected 引导, got ${guide?.textContent}`);
                  }
                }
                if (editLockVisible) {
                  const lock = queryTestId(
                    container,
                    `v4-queue-item-edit-lock-${item.queueItemId}`,
                  );
                  if (lock?.getAttribute("data-edit-lock-owner") !== editLockOwner) {
                    failures.push(
                      `${label} editLock owner: expected ${editLockOwner}, got ${lock?.getAttribute("data-edit-lock-owner")}`,
                    );
                  }
                  const expectedLockText =
                    editLockOwner === "self" ? "正在下方编辑" : "正在其他窗口或设备编辑";
                  if (!lock?.textContent?.includes(expectedLockText)) {
                    failures.push(
                      `${label} editLock text: expected ${expectedLockText}, got ${lock?.textContent}`,
                    );
                  }
                }
                const row = container.querySelector<HTMLElement>(
                  `li[data-testid="v4-queue-item-${item.queueItemId}"]`,
                );
                const hasPendingStatus = row?.textContent?.includes("等待引导当前任务…") ?? false;
                check("pendingStatus", hasPendingStatus, isGuide);

                const dragHandle = container.querySelector<HTMLButtonElement>(
                  '[data-v4-queue-drag-handle="true"]',
                );
                if (!dragHandle) {
                  failures.push(`${label} dragHandle missing`);
                } else if (dragHandle.disabled !== rowLocked) {
                  failures.push(
                    `${label} dragHandle disabled: expected ${rowLocked}, got ${dragHandle.disabled}`,
                  );
                }
              }
            }
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("dispatch × editPending × editLock 的按钮禁用状态", () => {
    const failures: string[] = [];
    const deliveries = ["queue", "guide"] as const;
    const dispatchStates = ["queued", "reserved", "promoting"] as const;
    const editPendingStates = [false, true] as const;
    const editLockOwners = ["none", "self", "other"] as const;

    for (const delivery of deliveries) {
      for (const dispatchState of dispatchStates) {
        for (const editPending of editPendingStates) {
          for (const editLockOwner of editLockOwners) {
            const label = `delivery=${delivery} dispatch=${dispatchState} editPending=${editPending} editLock=${editLockOwner}`;
            const item = matrixItem({
              delivery:
                delivery === "guide"
                  ? { requested: "guide", admitted: "guide" }
                  : { requested: "queue", admitted: "queue" },
              steer: delivery === "guide" ? { state: "steering" } : { state: "notRequested" },
              dispatch:
                dispatchState === "queued"
                  ? { state: "queued" }
                  : { state: dispatchState, reservationId: "res-1" },
              ...(editLockOwner === "none"
                ? {}
                : {
                    editLock: {
                      editorId: editLockOwner === "self" ? "editor-1" : "editor-2",
                      clientId: "desktop",
                    },
                  }),
            });
            const container = renderMatrixPanel({
              item,
              followupMode: "queue",
              canGuide: true,
              editPending,
              editorId: "editor-1",
              activeEditQueueItemId: editLockOwner === "self" ? item.queueItemId : null,
              activeEditLockConfirmed: editLockOwner === "self",
            });

            const editLocked = editLockOwner !== "none";
            const rowLocked = dispatchState !== "queued" || editPending || editLocked;
            const isGuide = delivery === "guide";
            const guideVisible = !isGuide && !editLocked;
            const requeueVisible = isGuide && !editLocked;
            const sendNowVisible = !editLocked;
            const editVisible = !editLocked;
            const deleteVisible = !editLocked;

            const checkButton = (name: string, testId: string, visible: boolean) => {
              const el = queryTestId(container, testId) as HTMLButtonElement | null;
              if ((el !== null) !== visible) {
                failures.push(`${label} ${name} visible: expected ${visible}, got ${el !== null}`);
                return;
              }
              if (el && el.disabled !== rowLocked) {
                failures.push(
                  `${label} ${name} disabled: expected ${rowLocked}, got ${el.disabled}`,
                );
              }
            };
            checkButton("guide", `v4-queue-item-guide-${item.queueItemId}`, guideVisible);
            checkButton("requeue", `v4-pending-guide-requeue-${item.queueItemId}`, requeueVisible);
            checkButton("sendNow", `v4-queue-item-send-now-${item.queueItemId}`, sendNowVisible);
            checkButton("edit", `v4-queue-item-edit-${item.queueItemId}`, editVisible);
            checkButton("delete", `v4-queue-item-delete-${item.queueItemId}`, deleteVisible);

            const dragHandle = container.querySelector<HTMLButtonElement>(
              '[data-v4-queue-drag-handle="true"]',
            );
            if (!dragHandle) {
              failures.push(`${label} dragHandle missing`);
            } else if (dragHandle.disabled !== rowLocked) {
              failures.push(
                `${label} dragHandle disabled: expected ${rowLocked}, got ${dragHandle.disabled}`,
              );
            }
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("缺少回调时对应按钮隐藏或禁用", () => {
    const failures: string[] = [];
    const cases: Array<{
      name: string;
      delivery: "queue" | "guide";
      testId: string;
    }> = [
      {
        name: "onGuideItem",
        delivery: "queue",
        testId: `v4-queue-item-guide-${MATRIX_ITEM_ID}`,
      },
      {
        name: "onRequeueItem",
        delivery: "guide",
        testId: `v4-pending-guide-requeue-${MATRIX_ITEM_ID}`,
      },
      {
        name: "onSendNow",
        delivery: "queue",
        testId: `v4-queue-item-send-now-${MATRIX_ITEM_ID}`,
      },
      {
        name: "onEditItem",
        delivery: "queue",
        testId: `v4-queue-item-edit-${MATRIX_ITEM_ID}`,
      },
      {
        name: "onDeleteItem",
        delivery: "queue",
        testId: `v4-queue-item-delete-${MATRIX_ITEM_ID}`,
      },
    ];
    for (const testCase of cases) {
      const item = matrixItem({
        delivery:
          testCase.delivery === "guide"
            ? { requested: "guide", admitted: "guide" }
            : { requested: "queue", admitted: "queue" },
        steer: testCase.delivery === "guide" ? { state: "steering" } : { state: "notRequested" },
      });
      const container = renderMatrixPanel({
        item,
        followupMode: "queue",
        canGuide: true,
        omitCallbacks: [testCase.name],
      });
      if (queryTestId(container, testCase.testId) !== null) {
        failures.push(`omit ${testCase.name}: expected button hidden`);
      }
    }

    const noMoveContainer = renderMatrixPanel({
      item: matrixItem(),
      omitCallbacks: ["onMoveItem"],
    });
    const dragHandle = noMoveContainer.querySelector<HTMLButtonElement>(
      '[data-v4-queue-drag-handle="true"]',
    );
    if (!dragHandle || !dragHandle.disabled) {
      failures.push("omit onMoveItem: drag handle should be disabled");
    }

    const otherLockItem = matrixItem({
      editLock: { editorId: "editor-2", clientId: "desktop" },
    });
    const noReleaseContainer = renderMatrixPanel({
      item: otherLockItem,
      omitCallbacks: ["onReleaseEditLock"],
    });
    if (
      queryTestId(noReleaseContainer, `v4-queue-item-release-edit-${MATRIX_ITEM_ID}`) !== null
    ) {
      failures.push("omit onReleaseEditLock: release button should be hidden");
    }
    expect(failures).toEqual([]);
  });

  it("暂停队列提示条与恢复按钮矩阵", () => {
    const failures: string[] = [];
    const pauseReasons = ["stopped", "error", "manual", undefined] as const;
    const resumeStates = [true, false] as const;
    const itemStates = ["empty", "non-empty"] as const;
    const expectedText: Record<string, string> = {
      stopped: "由于你中断了当前响应，队列已暂停",
      error: "由于当前响应出错，队列已暂停（内容未丢失）",
      manual: "队列已暂停",
      undefined: "队列已暂停",
    };
    for (const pauseReason of pauseReasons) {
      for (const hasResume of resumeStates) {
        for (const itemState of itemStates) {
          const label = `pauseReason=${String(pauseReason)} resume=${hasResume} items=${itemState}`;
          const html = renderToStaticMarkup(
            createElement(
              RaspberryCodeIntlProvider,
              { initialLocale: "zh-CN" },
              createElement(ConversationQueuePanel, {
                queue: {
                  autoDrain: false,
                  ...(pauseReason ? { pauseReason } : {}),
                  items: itemState === "empty" ? [] : [matrixItem()],
                },
                onResume: hasResume ? vi.fn() : undefined,
              }),
            ),
          );
          const container = document.createElement("div");
          container.innerHTML = html;
          if (!queryTestId(container, "v4-queue")) {
            failures.push(`${label}: panel should render`);
            continue;
          }
          const banner = queryTestId(container, "v4-queue-paused-banner");
          if (!banner) {
            failures.push(`${label}: paused banner missing`);
          } else if (!banner.textContent?.includes(expectedText[String(pauseReason)])) {
            failures.push(
              `${label}: banner text expected ${expectedText[String(pauseReason)]}, got ${banner.textContent}`,
            );
          }
          const resume = queryTestId(container, "v4-queue-resume");
          if ((resume !== null) !== hasResume) {
            failures.push(`${label}: resume visible expected ${hasResume}, got ${resume !== null}`);
          }
          const rows = container.querySelectorAll('li[data-testid^="v4-queue-item-"]');
          const expectedRows = itemState === "empty" ? 0 : 1;
          if (rows.length !== expectedRows) {
            failures.push(`${label}: rows expected ${expectedRows}, got ${rows.length}`);
          }
        }
      }
    }
    const emptyAutoDrain = renderToStaticMarkup(
      createElement(
        RaspberryCodeIntlProvider,
        { initialLocale: "zh-CN" },
        createElement(ConversationQueuePanel, {
          queue: { autoDrain: true, items: [] },
        }),
      ),
    );
    if (emptyAutoDrain !== "") {
      failures.push(
        `autoDrain=true empty items: expected empty markup, got ${emptyAutoDrain.slice(0, 80)}`,
      );
    }
    expect(failures).toEqual([]);
  });

  it("followupMode 缺省按 queue 处理", () => {
    const html = renderToStaticMarkup(
      createElement(
        RaspberryCodeIntlProvider,
        { initialLocale: "zh-CN" },
        createElement(ConversationQueuePanel, {
          queue: {
            autoDrain: true,
            items: [
              matrixItem({
                delivery: { requested: "guide", admitted: "guide" },
                steer: { state: "steering" },
              }),
            ],
          },
          onRequeueItem: vi.fn(),
        }),
      ),
    );
    expect(html).toContain("撤销引导");
    expect(html).not.toContain(">入队<");
  });

  it("按钮点击回调携带 queueItemId", () => {
    const onGuideItem = vi.fn();
    const onRequeueItem = vi.fn();
    const onSendNow = vi.fn();
    const onEditItem = vi.fn();
    const onDeleteItem = vi.fn();
    const onResume = vi.fn();
    const onReleaseEditLock = vi.fn();
    const onFocusEditInComposer = vi.fn();

    const queueRender = render(
      createElement(
        RaspberryCodeIntlProvider,
        { initialLocale: "zh-CN" },
        createElement(ConversationQueuePanel, {
          queue: { autoDrain: true, items: [matrixItem()] },
          followupMode: "queue",
          canGuide: true,
          onGuideItem,
          onRequeueItem,
          onSendNow,
          onEditItem,
          onDeleteItem,
          onMoveItem: vi.fn(),
          onResume,
          onReleaseEditLock,
          onFocusEditInComposer,
        }),
      ),
    );
    fireEvent.click(
      queueRender.container.querySelector(
        `[data-testid="v4-queue-item-guide-${MATRIX_ITEM_ID}"]`,
      )!,
    );
    expect(onGuideItem).toHaveBeenCalledWith(MATRIX_ITEM_ID);
    fireEvent.click(
      queueRender.container.querySelector(
        `[data-testid="v4-queue-item-send-now-${MATRIX_ITEM_ID}"]`,
      )!,
    );
    expect(onSendNow).toHaveBeenCalledWith(MATRIX_ITEM_ID);
    fireEvent.click(
      queueRender.container.querySelector(
        `[data-testid="v4-queue-item-edit-${MATRIX_ITEM_ID}"]`,
      )!,
    );
    expect(onEditItem).toHaveBeenCalledWith(MATRIX_ITEM_ID);
    fireEvent.click(
      queueRender.container.querySelector(
        `[data-testid="v4-queue-item-delete-${MATRIX_ITEM_ID}"]`,
      )!,
    );
    expect(onDeleteItem).toHaveBeenCalledWith(MATRIX_ITEM_ID);
    queueRender.unmount();

    const guideRender = render(
      createElement(
        RaspberryCodeIntlProvider,
        { initialLocale: "zh-CN" },
        createElement(ConversationQueuePanel, {
          queue: {
            autoDrain: true,
            items: [
              matrixItem({
                delivery: { requested: "guide", admitted: "guide" },
                steer: { state: "steering" },
              }),
            ],
          },
          followupMode: "guide",
          canGuide: true,
          onGuideItem,
          onRequeueItem,
          onSendNow,
          onEditItem,
          onDeleteItem,
          onMoveItem: vi.fn(),
        }),
      ),
    );
    fireEvent.click(
      guideRender.container.querySelector(
        `[data-testid="v4-pending-guide-requeue-${MATRIX_ITEM_ID}"]`,
      )!,
    );
    expect(onRequeueItem).toHaveBeenCalledWith(MATRIX_ITEM_ID);
    guideRender.unmount();

    const pausedRender = render(
      createElement(
        RaspberryCodeIntlProvider,
        { initialLocale: "zh-CN" },
        createElement(ConversationQueuePanel, {
          queue: { autoDrain: false, pauseReason: "stopped", items: [] },
          onResume,
        }),
      ),
    );
    fireEvent.click(
      pausedRender.container.querySelector('[data-testid="v4-queue-resume"]')!,
    );
    expect(onResume).toHaveBeenCalledTimes(1);
    pausedRender.unmount();

    const otherLockRender = render(
      createElement(
        RaspberryCodeIntlProvider,
        { initialLocale: "zh-CN" },
        createElement(ConversationQueuePanel, {
          queue: {
            autoDrain: true,
            items: [matrixItem({ editLock: { editorId: "editor-2", clientId: "desktop" } })],
          },
          editorId: "editor-1",
          onReleaseEditLock,
        }),
      ),
    );
    fireEvent.click(
      otherLockRender.container.querySelector(
        `[data-testid="v4-queue-item-release-edit-${MATRIX_ITEM_ID}"]`,
      )!,
    );
    expect(onReleaseEditLock).toHaveBeenCalledWith(MATRIX_ITEM_ID);
    otherLockRender.unmount();

    const selfLockRender = render(
      createElement(
        RaspberryCodeIntlProvider,
        { initialLocale: "zh-CN" },
        createElement(ConversationQueuePanel, {
          queue: {
            autoDrain: true,
            items: [matrixItem({ editLock: { editorId: "editor-1", clientId: "desktop" } })],
          },
          editorId: "editor-1",
          activeEditQueueItemId: MATRIX_ITEM_ID,
          activeEditLockConfirmed: true,
          onFocusEditInComposer,
        }),
      ),
    );
    fireEvent.click(
      selfLockRender.container.querySelector(
        `[data-testid="v4-queue-item-edit-lock-${MATRIX_ITEM_ID}"]`,
      )!,
    );
    expect(onFocusEditInComposer).toHaveBeenCalledTimes(1);
    selfLockRender.unmount();
  });
});
