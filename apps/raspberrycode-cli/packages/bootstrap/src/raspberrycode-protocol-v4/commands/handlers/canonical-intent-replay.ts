// edit/retry 的 canonical intent 重发原语：rewind 截断之后，把 projection resolver 解析出的
// canonical user intent（含附件引用、模型 Selection、goal 命令语义）重新发起为一轮。
// 从 fork-edit-retry.ts 抽出：editUserQuery 与 retryTurn 共用，forkAssistant 不经过这里
// （fork 只做 conversation-only copy，不 rewind、不重发）。
import type {
  CommandEnvelope,
  CommandPayloadMap,
  SubmissionMode,
} from "@raspberrycode/shared/raspberrycode-protocol-v4";
import type { mapAttachmentRefsToTurnAttachments } from "../attachment-refs.js";
import { resolveOrdinaryQueueModelSelection } from "../input-admission.js";
import { inputIntentMetadataFromCanonical } from "../input-intent.js";
import { preflightPromptTurn, startPreflightedPromptTurn } from "../prompt-turn.js";
import type { V4CommandCoreHost, V4SessionRecordView } from "../types.js";
import { applyGoalCommand } from "./goal-compact.js";
import type { ConversationEditTarget } from "../../product-projection.js";

const EDIT_QUEUE_FALLBACK_REASON = "edit.admissionRace";

export function stableAttachmentRefs(editTarget: ConversationEditTarget) {
  return editTarget.intent.attachments?.flatMap((attachment) =>
    attachment.ref ? [{ ...attachment, ref: attachment.ref }] : [],
  );
}

/**
 * 编辑/重试的 mode 与 Plan 来源：Composer 显式提交优先。
 *
 * 根因：原输入在 build 下提交、用户随后在审批框切到完全访问，重试回放原 intent 的
 * build 会把会话静默降级，子代理重新弹权限窗。重试没有编辑态，缺省取会话当前值；
 * 编辑态由 Composer 载入原配置（docs/ui/composer-edit-mode.md），缺省沿用原 intent。
 */
function resolveReplayExecutionState(
  record: V4SessionRecordView,
  envelope: CommandEnvelope,
  editTarget: ConversationEditTarget,
): { mode?: SubmissionMode; planEnabled?: boolean } {
  const payload =
    envelope.type === "editUserQuery"
      ? (envelope.payload as CommandPayloadMap["editUserQuery"])
      : envelope.type === "retryTurn"
        ? (envelope.payload as CommandPayloadMap["retryTurn"])
        : undefined;
  const fallback =
    envelope.type === "retryTurn"
      ? currentSessionExecutionState(record)
      : {
          ...(editTarget.intent.mode !== undefined ? { mode: editTarget.intent.mode } : {}),
          ...(editTarget.intent.planEnabled !== undefined
            ? { planEnabled: editTarget.intent.planEnabled }
            : {}),
        };
  return {
    ...fallback,
    ...(payload?.mode !== undefined ? { mode: payload.mode } : {}),
    ...(payload?.planEnabled !== undefined ? { planEnabled: payload.planEnabled } : {}),
  };
}

function currentSessionExecutionState(record: V4SessionRecordView): {
  mode?: SubmissionMode;
  planEnabled?: boolean;
} {
  const mode = record.app.getMode?.();
  return {
    // auto 未实现，按 build 提交（与 resolveSubmittedExecutionState 同一口径）。
    ...(mode !== undefined ? { mode: mode === "auto" ? "build" : mode } : {}),
    ...(record.app.runtime?.getPlanEnabled
      ? { planEnabled: record.app.runtime.getPlanEnabled() }
      : {}),
  };
}

function buildCanonicalIntent(
  record: V4SessionRecordView,
  envelope: CommandEnvelope,
  editTarget: ConversationEditTarget,
  text: string,
  attachmentRefs: ReturnType<typeof stableAttachmentRefs>,
  requireQueue: boolean,
) {
  const executionState = resolveReplayExecutionState(record, envelope, editTarget);
  const intent = inputIntentMetadataFromCanonical(
    envelope,
    {
      kind: editTarget.intent.kind,
      conversationQuotes:
        envelope.type === "editUserQuery"
          ? ((envelope.payload as CommandPayloadMap["editUserQuery"]).conversationQuotes ??
            editTarget.intent.conversationQuotes)
          : editTarget.intent.conversationQuotes,
      text: editTarget.intent.text,
      genUiContext: editTarget.intent.genUiContext,
      sourceCommandId: editTarget.intent.sourceCommandId,
      clientId: editTarget.intent.clientId,
      queueItemId: editTarget.intent.queueItemId,
      requestedDelivery: editTarget.intent.requestedDelivery,
      admittedDelivery: editTarget.intent.admittedDelivery,
      fallbackReasonCode: editTarget.intent.fallbackReasonCode,
      modelSelection: editTarget.intent.modelSelection,
      mode: executionState.mode,
      planEnabled: executionState.planEnabled,
      attachmentRefs,
      provenance: editTarget.intent.provenance,
    },
    text,
  );
  if (requireQueue) {
    intent.modelSelection = resolveOrdinaryQueueModelSelection(record, intent.modelSelection);
    intent.requestedDelivery = "queue";
    intent.admittedDelivery = "queue";
    intent.fallbackReasonCode = EDIT_QUEUE_FALLBACK_REASON;
  }
  return intent;
}

/** destructive edit/retry 在提交 branch cut 前调用；只检查模型，不接纳输入。 */
export async function preflightCanonicalIntent(
  host: V4CommandCoreHost,
  record: V4SessionRecordView,
  envelope: CommandEnvelope,
  editTarget: ConversationEditTarget,
  text: string,
  attachmentRefs: ReturnType<typeof stableAttachmentRefs>,
  attachments: Awaited<ReturnType<typeof mapAttachmentRefsToTurnAttachments>>,
): Promise<void> {
  if (editTarget.intent.kind === "sendGoalCommand") return;
  const intent = buildCanonicalIntent(record, envelope, editTarget, text, attachmentRefs, false);
  await preflightPromptTurn(host, record, {
    content: text,
    inputId: envelope.commandId,
    intent,
    ...(attachments ? { attachments } : {}),
  });
}

export async function startCanonicalIntent(
  host: V4CommandCoreHost,
  record: V4SessionRecordView,
  envelope: CommandEnvelope,
  editTarget: ConversationEditTarget,
  text: string,
  attachmentRefs: ReturnType<typeof stableAttachmentRefs>,
  attachments: Awaited<ReturnType<typeof mapAttachmentRefsToTurnAttachments>>,
  options?: { requireQueue?: boolean },
): Promise<void> {
  const requireQueue = options?.requireQueue === true;
  const intent = buildCanonicalIntent(
    record,
    envelope,
    editTarget,
    text,
    attachmentRefs,
    requireQueue,
  );
  if (editTarget.intent.kind === "sendGoalCommand") {
    await applyGoalCommand(host, record, {
      inputId: envelope.commandId,
      objective: text,
      intent,
    });
    return;
  }
  const started = await startPreflightedPromptTurn(host, record, {
    content: text,
    inputId: envelope.commandId,
    intent,
    ...(requireQueue ? { requireQueue: true } : {}),
    ...(attachments ? { attachments } : {}),
  });
  if (requireQueue && started.admission.kind !== "queued") {
    throw new Error("edited input was not admitted to the queue");
  }
}
