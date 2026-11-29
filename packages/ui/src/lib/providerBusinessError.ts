/** 与 core `model-errors.ts` 中 anomaly guard 文案保持一致。 */
export const SUSPICIOUS_EMPTY_MODEL_RESULT_MESSAGE =
  "Model returned no text, no tool calls, and no usage before completing the turn.";

import {
  requestVerificationActionMessages,
  requestVerificationRecoveryAction,
  type RequestVerificationRecoveryAction,
} from "@/request-security-edition/errors.js";
export {
  resolveRequestVerificationBusinessCode,
  isRequestVerificationTerminalError,
  isRequestVerificationRejectedMessage,
  REQUEST_VERIFICATION_REJECTED_MESSAGE,
} from "@/request-security-edition/errors.js";
/**
 * raspberrycode-plan / Coding Plan 业务错误码与前端处理约定。
 *
 * | 场景           | code | HTTP | 前端处理 |
 * |----------------|------|------|----------|
 * | JWT 缺失/失效  | 1006 | 200  | 跳登录或重新授权 |
 * | 配额不足       | 1005 | 200  | 禁用入口，刷新配额 |
 * | 模型不可用     | 3006 | 400  | 切换到 Built-in Provider 中的其他模型 |
 * | 参数错误       | 3001 | 400  | 检查请求体 |
 * | 安全校验拒绝   | 3007 | 403  | 客户端无法完成安全校验，提示联系支持 |
 * | 模型并发上限   | 3010 | 429  | Start Plan 下走升级横幅 |
 * | 请求过频       | 3002/429 | 429 | 限流提示，稍后重试 |
 * | 上游 HTTP 异常 | 2007 | 500  | 可重试；刷新配额，勿本地扣额度 |
 */

export const PROVIDER_BUSINESS_ERROR_CODES = [
  "1006",
  "1005",
  "3006",
  "3001",
  "3007",
  "3008",
  "3009",
  "3010",
  "3002",
  "2007",
  "429",
] as const;

export type ProviderBusinessErrorCode = (typeof PROVIDER_BUSINESS_ERROR_CODES)[number];

export type ProviderBusinessErrorUiAction =
  | "login"
  | "refresh-quota"
  | "switch-model"
  | RequestVerificationRecoveryAction
  | "retry-later"
  | "upgrade";

export const PROVIDER_BUSINESS_ERROR_MESSAGE_IDS: Record<ProviderBusinessErrorCode, string> = {
  "1006": "raspberrycode.error.providerBusiness.1006",
  "1005": "raspberrycode.error.providerBusiness.1005",
  "3006": "raspberrycode.error.providerBusiness.3006",
  "3002": "raspberrycode.error.providerBusiness.3002",
  "3001": "raspberrycode.error.providerBusiness.3001",
  "3007": "raspberrycode.error.providerBusiness.3007",
  "3008": "raspberrycode.error.providerBusiness.3008",
  "3009": "raspberrycode.error.providerBusiness.3009",
  "3010": "raspberrycode.error.providerBusiness.3010",
  "2007": "raspberrycode.error.providerBusiness.2007",
  "429": "raspberrycode.error.providerBusiness.429",
};

export const PROVIDER_BUSINESS_ERROR_ACTION_MESSAGE_IDS: Record<
  ProviderBusinessErrorUiAction,
  string
> = {
  login: "chat.error.action.relogin",
  "refresh-quota": "chat.error.action.refreshQuota",
  "switch-model": "chat.error.action.switchModel",
  ...requestVerificationActionMessages,
  "retry-later": "chat.error.action.retryLater",
  upgrade: "chat.quota.action.upgrade",
};

const PROVIDER_BUSINESS_ERROR_UI_ACTIONS: Record<
  ProviderBusinessErrorCode,
  ProviderBusinessErrorUiAction | null
> = {
  "1006": "login",
  "1005": "refresh-quota",
  "3006": "switch-model",
  "3001": null,
  "3007": requestVerificationRecoveryAction,
  // 3008/3009/3010 并发上限：Start Plan 下走升级横幅，非 Start Plan 走 upgrade 动作
  "3008": "upgrade",
  "3009": "upgrade",
  "3010": "upgrade",
  "3002": "retry-later",
  "2007": "retry-later",
  "429": "retry-later",
};

export function isProviderBusinessErrorCode(
  code: string | undefined,
): code is ProviderBusinessErrorCode {
  if (!code) {
    return false;
  }
  return (PROVIDER_BUSINESS_ERROR_CODES as readonly string[]).includes(code);
}

export function getProviderBusinessErrorMessageId(code: string | undefined): string | undefined {
  if (!isProviderBusinessErrorCode(code)) {
    return undefined;
  }
  return PROVIDER_BUSINESS_ERROR_MESSAGE_IDS[code];
}

export function getProviderBusinessErrorUiAction(
  code: string | undefined,
): ProviderBusinessErrorUiAction | null {
  if (!isProviderBusinessErrorCode(code)) {
    return null;
  }
  return PROVIDER_BUSINESS_ERROR_UI_ACTIONS[code];
}

export const PROVIDER_QUOTA_BANNER_BUSINESS_CODES = [
  "1308",
  "1309",
  "1310",
  "1311",
  "1313",
  "1314",
  "1315",
  "1316",
  "1317",
  "1318",
  "1319",
  "1320",
  "1321",
] as const;

export type ProviderQuotaBannerBusinessCode = (typeof PROVIDER_QUOTA_BANNER_BUSINESS_CODES)[number];

const PROVIDER_QUOTA_BANNER_BUSINESS_CODE_SET = new Set<string>(PROVIDER_QUOTA_BANNER_BUSINESS_CODES);

export function resolveProviderQuotaBannerBusinessCode(
  code: string | undefined,
): ProviderQuotaBannerBusinessCode | undefined {
  const normalizedCode = code?.trim();
  if (normalizedCode && PROVIDER_QUOTA_BANNER_BUSINESS_CODE_SET.has(normalizedCode)) {
    // 1308/1309/1310/1311/1313-1321 是部分 provider 的额度、
    // 套餐或账号使用边界，不应被普通错误横幅盖住升级入口。
    return normalizedCode as ProviderQuotaBannerBusinessCode;
  }
  return undefined;
}

/** 上游 500 类错误：重试前建议刷新配额快照，避免 UI 本地误扣额度。 */
export function shouldRefreshQuotaOnProviderBusinessRetry(code: string | undefined): boolean {
  return code === "2007" || code === "1005";
}

export function isSuspiciousEmptyModelResultMessage(message: string | undefined): boolean {
  if (!message) {
    return false;
  }

  return (
    message.includes(SUSPICIOUS_EMPTY_MODEL_RESULT_MESSAGE) ||
    message.includes("Model returned no text")
  );
}
