// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import type { ConversationSnapshot } from "@raspberrycode/shared/raspberrycode-protocol-v4";
import { TID_V4_EDIT_HISTORICAL_CONFIRM_DIALOG } from "@raspberrycode/shared/test-ids";
import {
  confirmHistoricalUserQueryEdit,
  countSubsequentRealUserRows,
} from "@/composer-edit-mode/index.js";
import { useConfirmDialogStore } from "@/store/confirmDialogStore.js";

function makeSnapshot(): ConversationSnapshot {
  return {
    sessionId: "session-1",
    revision: 1,
    logEpoch: "epoch-1",
    rows: {
      window: [
        {
          rowId: 1,
          turnId: "turn-1",
          createdAt: 1,
          createdAtSeq: 1,
          kind: "userInput",
          origin: "realUser",
          entityId: "u1",
          text: "第一条",
          actions: { canEdit: true, canRevert: true, editDisposition: "rewind" },
        },
        {
          rowId: 2,
          turnId: "turn-2",
          createdAt: 2,
          createdAtSeq: 2,
          kind: "userInput",
          origin: "realUser",
          entityId: "u2",
          text: "第二条",
          actions: { canEdit: true, canRevert: true, editDisposition: "rewind" },
        },
      ],
      totalCount: 2,
    },
    queue: { items: [], autoDrain: true },
  } as unknown as ConversationSnapshot;
}

const intl = {
  formatMessage: (
    descriptor: { id: string },
    values?: Record<string, string | number>,
  ): string => `${descriptor.id}:${JSON.stringify(values ?? {})}`,
};

afterEach(() => {
  useConfirmDialogStore.setState({ pendingRequest: undefined });
});

describe("编辑历史消息的级联撤销二次确认", () => {
  it("统计目标消息之后的 realUser 输入数量", () => {
    const snapshot = makeSnapshot();
    expect(countSubsequentRealUserRows(snapshot, 1)).toBe(1);
    expect(countSubsequentRealUserRows(snapshot, 2)).toBe(0);
  });

  it("非最后一条消息提交前弹出二次确认，确认后放行", async () => {
    const pending = confirmHistoricalUserQueryEdit({
      snapshot: makeSnapshot(),
      rowId: 1,
      intl,
    });
    const request = useConfirmDialogStore.getState().pendingRequest;
    expect(request?.testId).toBe(TID_V4_EDIT_HISTORICAL_CONFIRM_DIALOG);
    expect(request?.description).toContain('"count":1');
    useConfirmDialogStore.getState().settleConfirmation(true);
    await expect(pending).resolves.toBe(true);
  });

  it("取消二次确认时阻止提交", async () => {
    const pending = confirmHistoricalUserQueryEdit({
      snapshot: makeSnapshot(),
      rowId: 1,
      intl,
    });
    useConfirmDialogStore.getState().settleConfirmation(false);
    await expect(pending).resolves.toBe(false);
  });

  it("最后一条消息不弹确认直接放行", async () => {
    await expect(
      confirmHistoricalUserQueryEdit({
        snapshot: makeSnapshot(),
        rowId: 2,
        intl,
      }),
    ).resolves.toBe(true);
    expect(useConfirmDialogStore.getState().pendingRequest).toBeUndefined();
  });
});
