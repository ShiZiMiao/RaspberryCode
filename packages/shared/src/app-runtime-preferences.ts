import { z } from "zod";

export const appToolSearchModeSchema = z.enum(["auto", "local", "off"]);
export type AppToolSearchMode = z.infer<typeof appToolSearchModeSchema>;
/**
 * App 设置缺省的 ToolSearch 模式：设置 schema、Host 偏好响应与设置页初始显示都读这一处。
 * 独立 CLI 不读 App 设置，默认值另行定义；旧 Host 协议响应缺字段时仍按 off 解析。
 */
export const DEFAULT_APP_TOOL_SEARCH_MODE: AppToolSearchMode = "off";

export const COMPACT_THRESHOLD_MODES = ["default", "tokens", "percent"] as const;
export const compactThresholdModeSchema = z.enum(COMPACT_THRESHOLD_MODES);
export type CompactThresholdMode = z.infer<typeof compactThresholdModeSchema>;

export const MIN_COMPACT_THRESHOLD_TOKENS = 1_000;
export const MIN_COMPACT_THRESHOLD_PERCENT = 1;
export const MAX_COMPACT_THRESHOLD_PERCENT = 99;

export const compactThresholdRuleSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("default") }).strict(),
  z
    .object({
      mode: z.literal("tokens"),
      tokens: z.number().int().min(MIN_COMPACT_THRESHOLD_TOKENS),
    })
    .strict(),
  z
    .object({
      mode: z.literal("percent"),
      percent: z
        .number()
        .int()
        .min(MIN_COMPACT_THRESHOLD_PERCENT)
        .max(MAX_COMPACT_THRESHOLD_PERCENT),
    })
    .strict(),
]);
export type CompactThresholdRule = z.infer<typeof compactThresholdRuleSchema>;

export const compactThresholdModelOverrideSchema = z
  .object({
    providerId: z.string().trim().min(1),
    modelId: z.string().trim().min(1),
    rule: compactThresholdRuleSchema,
  })
  .strict();
export type CompactThresholdModelOverride = z.infer<typeof compactThresholdModelOverrideSchema>;

export const compactThresholdSettingsSchema = z
  .object({
    default: compactThresholdRuleSchema.optional(),
    byModel: z.array(compactThresholdModelOverrideSchema).max(256).optional(),
  })
  .strict();
export type CompactThresholdSettings = z.infer<typeof compactThresholdSettingsSchema>;

export const APP_RUNTIME_PREFERENCES_CHANGED_BROADCAST_CHANNEL = "settings:app-runtime-preferences";
export const ASK_USER_QUESTION_E2E_CLOCK_SCALE_ENV = "RASPBERRYCODE_E2E_ASK_USER_QUESTION_CLOCK_SCALE";

export const appRuntimePreferencesChangedBroadcastPayloadSchema = z
  .object({
    askUserQuestionAutoResolutionEnabled: z.boolean(),
    modelIoFullRetentionEnabled: z.boolean().default(false),
    pluginAutoRecommendationEnabled: z.boolean().default(false),
  })
  .strict();

export type AppRuntimePreferencesChangedBroadcastPayload = z.infer<
  typeof appRuntimePreferencesChangedBroadcastPayloadSchema
>;
