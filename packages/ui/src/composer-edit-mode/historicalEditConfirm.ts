// 编辑历史消息的级联撤销二次确认：提交 editUserQuery 前，若目标消息之后还有
// realUser 输入，先让用户确认后续消息会一并被撤销。
import type { ConversationSnapshot } from "@raspberrycode/shared/raspberrycode-protocol-v4";
import { TID_V4_EDIT_HISTORICAL_CONFIRM_DIALOG } from "@raspberrycode/shared/test-ids";
import { useConfirmDialogStore } from "@/store/confirmDialogStore.js";

/** 统计该 user 行之后还有多少条 realUser 输入。 */
export function countSubsequentRealUserRows(
  snapshot: ConversationSnapshot,
  rowId: number,
): number {
  const rows = snapshot.rows.window;
  const index = rows.findIndex((row) => row.rowId === rowId);
  if (index < 0) return 0;
  let count = 0;
  for (let i = index + 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (row?.kind === "userInput" && row.origin === "realUser") count += 1;
  }
  return count;
}

export async function confirmHistoricalUserQueryEdit(params: {
  snapshot: ConversationSnapshot;
  rowId: number;
  intl: {
    formatMessage: (
      descriptor: { id: string },
      values?: Record<string, string | number>,
    ) => string;
  };
}): Promise<boolean> {
  const count = countSubsequentRealUserRows(params.snapshot, params.rowId);
  if (count <= 0) return true;
  return useConfirmDialogStore.getState().requestConfirmation({
    testId: TID_V4_EDIT_HISTORICAL_CONFIRM_DIALOG,
    intent: "edit-historical-message",
    title: params.intl.formatMessage({ id: "chat.composerEdit.historicalConfirm.title" }),
    description: params.intl.formatMessage(
      { id: "chat.composerEdit.historicalConfirm.description" },
      { count },
    ),
    confirmLabel: params.intl.formatMessage({ id: "chat.composerEdit.historicalConfirm.confirm" }),
    confirmVariant: "destructive",
  });
}
