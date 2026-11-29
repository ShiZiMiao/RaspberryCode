import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { SessionErrorInfo } from "@raspberrycode/shared/raspberrycode-protocol-v4";
import { resolveProviderQuotaBannerBusinessCode } from "@/lib/providerBusinessError.js";
import {
  buildSessionQuotaBannerDismissKey,
  buildSessionQuotaBannerState,
} from "@/v4/sessionQuotaBannerState.js";
import type { McpUnavailableNotice } from "@/v4/mcpUnavailableBannerNotice.js";
import { sessionQuotaBannerDismissalStore } from "@/v4/sessionQuotaBannerDismissalStore.js";

/**
 * V4 额度业务错误提示。
 *
 * 只消费服务端返回的业务码；上游额度查询（BigModel monitor）与 Start Plan
 * 额度桶提醒已随中立化移除，不再读取 usage stats 服务。
 */
export function useV4SessionQuotaBanner(params: {
  sessionId: string | null;
  error: SessionErrorInfo | null;
  errorKey: string | null;
  modelId: string | null;
  /**
   * 官方 Server MCP 不可用的事实。由调用方从 conversation rows 解析——它是会话事件的投影，
   * 与额度服务无关，不放进这个 hook 里取。
   */
  mcpUnavailableNotice?: McpUnavailableNotice | null;
}) {
  const modelId = params.modelId?.trim() || null;
  const providerLimitedCode = resolveProviderQuotaBannerBusinessCode(params.error?.code);
  // 展示规则（含 provider 范围）由 sessionQuotaBannerState 统一判定；这里只透传业务码。
  const serverProviderLimited = Boolean(providerLimitedCode);

  const state = useMemo(
    () =>
      buildSessionQuotaBannerState({
        modelId,
        ...(providerLimitedCode ? { serverProviderLimitedBusinessCode: providerLimitedCode } : {}),
        ...(serverProviderLimited
          ? { serverProviderLimitedMessage: params.error?.message ?? null }
          : {}),
        ...(params.mcpUnavailableNotice
          ? { mcpUnavailableNotice: params.mcpUnavailableNotice }
          : {}),
      }),
    [
      modelId,
      params.error?.message,
      params.mcpUnavailableNotice,
      providerLimitedCode,
      serverProviderLimited,
    ],
  );

  // 只有命中服务端业务错误分支的展示才接管 composer 错误。
  const takesOverError = Boolean(serverProviderLimited && state.kind === "provider-limited");

  const dismissKey = buildSessionQuotaBannerDismissKey(
    state,
    takesOverError ? params.errorKey : null,
  );
  useSyncExternalStore(
    sessionQuotaBannerDismissalStore.subscribe,
    sessionQuotaBannerDismissalStore.getSnapshot,
    sessionQuotaBannerDismissalStore.getSnapshot,
  );
  const dismissed = Boolean(
    params.sessionId &&
      dismissKey &&
      sessionQuotaBannerDismissalStore.isDismissed(params.sessionId, dismissKey),
  );

  const dismiss = useCallback(() => {
    if (!params.sessionId || !dismissKey) return;
    sessionQuotaBannerDismissalStore.dismiss(params.sessionId, dismissKey);
  }, [dismissKey, params.sessionId]);

  return {
    state,
    dismissKey,
    dismissed,
    dismiss,
    takesOverError,
  } as const;
}
