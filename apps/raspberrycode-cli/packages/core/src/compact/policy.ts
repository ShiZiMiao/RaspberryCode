import {
  DEFAULT_RASPBERRYCODE_MODEL_CONTEXT_BUDGET_STRATEGY as DEFAULT_BUDGET_STRATEGY,
  MAX_COMPACT_THRESHOLD_PERCENT,
  MIN_COMPACT_THRESHOLD_PERCENT,
  MIN_COMPACT_THRESHOLD_TOKENS,
  type CompactThresholdRule,
  type CompactThresholdSettings,
} from "@raspberrycode/shared";
import type { CompactModelMessage } from "./manual.js";
import { estimateMessageTokens, hasEnoughMessagesToCompact } from "./manual.js";
import type { LocalMicrocompactPolicyConfig } from "./microcompact.js";

export const DEFAULT_COMPACT_CONTEXT_WINDOW = 200_000;
// 正常请求默认输出已收敛到 32K，auto compact 必须预留同一目标；
// 否则请求预算和压缩窗口会继续按两套常量计算。
export const DEFAULT_AUTOCOMPACT_OUTPUT_RESERVE_TOKENS = 32_000;
export const PREFLIGHT_AUTOCOMPACT_OUTPUT_RESERVE_TOKENS = 21_000;
// 大窗口按上下文比例预留摘要输出空间；窗口不超过 262,500 时 8% 不超过 21K。
export const AUTOCOMPACT_OUTPUT_RESERVE_RATIO = 0.08;
export const AUTOCOMPACT_BUFFER_TOKENS = 13_000;
export const DEFAULT_AUTOCOMPACT_THRESHOLD_PERCENT = 100;
export const MAX_CONSECUTIVE_AUTOCOMPACT_FAILURES = 3;

export interface AutoCompactPolicyConfig {
  enabled?: boolean;
  contextWindow?: number;
  maxOutputTokens?: number;
  modelContextBudgetStrategy?: "legacy" | "preflight-v1";
  summaryReserveTokens?: number;
  bufferTokens?: number;
  thresholdPercentOverride?: number;
  maxConsecutiveFailures?: number;
  microcompact?: LocalMicrocompactPolicyConfig;
  /** 用户自定义阈值设置（全局默认 + 按模型覆盖）；未设置时使用内置默认公式。 */
  thresholdSettings?: CompactThresholdSettings;
}

export interface CompactThresholdModelIdentity {
  providerId: string;
  modelId: string;
}

export type AutoCompactThresholdSource = "default" | "global" | "model";
export type AutoCompactThresholdMode = "default" | "tokens" | "percent";

export interface AutoCompactThresholdResolution {
  threshold: number;
  source: AutoCompactThresholdSource;
  mode: AutoCompactThresholdMode;
}

export type AutoCompactTokenSource = "estimate" | "provider_usage";

export interface AutoCompactTokenOverride {
  baseTokenCount?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  contextUsageTokenCount?: number;
  incrementalTokenCount?: number;
  outputTokens?: number;
  source: Extract<AutoCompactTokenSource, "provider_usage">;
  tokenCount: number;
}

export interface AutoCompactDecision {
  shouldCompact: boolean;
  tokenCount: number;
  tokenSource: AutoCompactTokenSource;
  estimatedTokenCount: number;
  providerCacheReadTokens?: number;
  providerCacheWriteTokens?: number;
  providerBaseTokenCount?: number;
  providerContextUsageTokenCount?: number;
  providerIncrementalTokenCount?: number;
  providerOutputTokens?: number;
  threshold: number;
  contextWindow: number;
  effectiveContextWindow: number;
  maxOutputTokens?: number;
  modelContextBudgetStrategy: "legacy" | "preflight-v1";
  outputReserveTokens: number;
  thresholdPercent: number;
  thresholdSource: AutoCompactThresholdSource;
  thresholdMode: AutoCompactThresholdMode;
  reason:
    | "disabled"
    | "not_enough_messages"
    | "circuit_breaker"
    | "below_threshold"
    | "above_threshold";
}

export function getEffectiveContextWindowSize(config: AutoCompactPolicyConfig = {}): number {
  const contextWindow = positiveInt(config.contextWindow) ?? DEFAULT_COMPACT_CONTEXT_WINDOW;
  // provider 的 context window 是 input + output 共享窗口；自动压缩只能让出输入侧，
  // 因此阈值分母必须先扣掉当前模型允许的 output token，而不是继续吃完整 contextWindow。
  const reserve = Math.min(getAutoCompactOutputReserveTokens(config), contextWindow);
  return Math.max(0, contextWindow - reserve);
}

export function getAutoCompactOutputReserveTokens(config: AutoCompactPolicyConfig = {}): number {
  const contextWindow = positiveInt(config.contextWindow) ?? DEFAULT_COMPACT_CONTEXT_WINDOW;
  const effectiveMaxOutputTokens =
    positiveInt(config.maxOutputTokens) ?? DEFAULT_AUTOCOMPACT_OUTPUT_RESERVE_TOKENS;
  // 旧 legacy 分支为完整模型输出预留窗口，既过早压缩又要求远端选择；
  // 现在至少保留 21K，大窗口按 8% 增加，且不超过模型输出上限。
  const proportionalReserve = Math.max(
    PREFLIGHT_AUTOCOMPACT_OUTPUT_RESERVE_TOKENS,
    Math.floor(contextWindow * AUTOCOMPACT_OUTPUT_RESERVE_RATIO),
  );
  return Math.min(effectiveMaxOutputTokens, proportionalReserve);
}

export function resolveAutoCompactThreshold(
  config: AutoCompactPolicyConfig = {},
  model?: CompactThresholdModelIdentity,
): AutoCompactThresholdResolution {
  const contextWindow = positiveInt(config.contextWindow) ?? DEFAULT_COMPACT_CONTEXT_WINDOW;
  const effectiveContextWindow = getEffectiveContextWindowSize(config);
  const buffer = positiveInt(config.bufferTokens) ?? AUTOCOMPACT_BUFFER_TOKENS;
  const defaultThreshold = Math.max(0, effectiveContextWindow - buffer);
  const settings = config.thresholdSettings;

  if (model && settings?.byModel) {
    const override = settings.byModel.find(
      (entry) => entry.providerId === model.providerId && entry.modelId === model.modelId,
    );
    if (override) {
      const custom = resolveCustomAutoCompactThreshold(override.rule, {
        contextWindow,
        effectiveContextWindow,
      });
      if (custom !== undefined) {
        return { threshold: custom, source: "model", mode: override.rule.mode };
      }
    }
  }

  if (settings?.default) {
    const custom = resolveCustomAutoCompactThreshold(settings.default, {
      contextWindow,
      effectiveContextWindow,
    });
    if (custom !== undefined) {
      return { threshold: custom, source: "global", mode: settings.default.mode };
    }
  }

  return { threshold: defaultThreshold, source: "default", mode: "default" };
}

export function getAutoCompactThreshold(
  config: AutoCompactPolicyConfig = {},
  model?: CompactThresholdModelIdentity,
): number {
  return resolveAutoCompactThreshold(config, model).threshold;
}

function resolveCustomAutoCompactThreshold(
  rule: CompactThresholdRule | undefined,
  input: { contextWindow: number; effectiveContextWindow: number },
): number | undefined {
  if (!rule || rule.mode === "default") return undefined;
  if (rule.mode === "tokens") {
    const tokens = positiveInt(rule.tokens);
    if (
      tokens === undefined ||
      tokens < MIN_COMPACT_THRESHOLD_TOKENS ||
      tokens >= input.contextWindow
    ) {
      return undefined;
    }
    return Math.min(tokens, input.effectiveContextWindow);
  }
  if (rule.mode === "percent") {
    const percent = rule.percent;
    if (
      !Number.isFinite(percent) ||
      percent < MIN_COMPACT_THRESHOLD_PERCENT ||
      percent > MAX_COMPACT_THRESHOLD_PERCENT
    ) {
      return undefined;
    }
    const raw = Math.floor((input.contextWindow * percent) / 100);
    const clamped = Math.min(raw, input.effectiveContextWindow);
    return Math.max(Math.min(MIN_COMPACT_THRESHOLD_TOKENS, input.effectiveContextWindow), clamped);
  }
  return undefined;
}

export function shouldAutoCompact(input: {
  messages: readonly CompactModelMessage[];
  config?: AutoCompactPolicyConfig;
  consecutiveFailures?: number;
  tokenOverride?: AutoCompactTokenOverride;
  model?: CompactThresholdModelIdentity;
}): AutoCompactDecision {
  const config = input.config ?? {};
  const contextWindow = positiveInt(config.contextWindow) ?? DEFAULT_COMPACT_CONTEXT_WINDOW;
  const effectiveContextWindow = getEffectiveContextWindowSize(config);
  const outputReserveTokens = Math.min(getAutoCompactOutputReserveTokens(config), contextWindow);
  const thresholdResolution = resolveAutoCompactThreshold(config, input.model);
  const threshold = thresholdResolution.threshold;
  const thresholdPercent = DEFAULT_AUTOCOMPACT_THRESHOLD_PERCENT;
  const estimatedTokenCount = estimateMessageTokens(input.messages);
  const tokenCount = input.tokenOverride?.tokenCount ?? estimatedTokenCount;
  const tokenSource = input.tokenOverride?.source ?? "estimate";
  const common = {
    contextWindow,
    effectiveContextWindow,
    estimatedTokenCount,
    providerCacheReadTokens: input.tokenOverride?.cacheReadTokens,
    providerCacheWriteTokens: input.tokenOverride?.cacheWriteTokens,
    maxOutputTokens: positiveInt(config.maxOutputTokens),
    modelContextBudgetStrategy: DEFAULT_BUDGET_STRATEGY,
    outputReserveTokens,
    providerBaseTokenCount: input.tokenOverride?.baseTokenCount,
    providerContextUsageTokenCount: input.tokenOverride?.contextUsageTokenCount,
    providerIncrementalTokenCount: input.tokenOverride?.incrementalTokenCount,
    providerOutputTokens: input.tokenOverride?.outputTokens,
    threshold,
    thresholdPercent,
    thresholdSource: thresholdResolution.source,
    thresholdMode: thresholdResolution.mode,
    tokenCount,
    tokenSource,
  } satisfies Omit<AutoCompactDecision, "reason" | "shouldCompact">;

  if (config.enabled === false) {
    return { ...common, shouldCompact: false, reason: "disabled" };
  }

  if (!hasEnoughMessagesToCompact(input.messages)) {
    return {
      ...common,
      shouldCompact: false,
      reason: "not_enough_messages",
    };
  }

  const maxFailures =
    positiveInt(config.maxConsecutiveFailures) ?? MAX_CONSECUTIVE_AUTOCOMPACT_FAILURES;
  if ((input.consecutiveFailures ?? 0) >= maxFailures) {
    return {
      ...common,
      shouldCompact: false,
      reason: "circuit_breaker",
    };
  }

  if (tokenCount < threshold) {
    return {
      ...common,
      shouldCompact: false,
      reason: "below_threshold",
    };
  }

  return { ...common, shouldCompact: true, reason: "above_threshold" };
}

function positiveInt(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value < 0) return undefined;
  return Math.floor(value);
}
