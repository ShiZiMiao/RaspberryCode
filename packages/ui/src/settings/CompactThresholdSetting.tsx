import { useCallback, useEffect, useMemo, useState } from "react";
import { XIcon } from "lucide-react";
import type { IProviderSettingsService, ProviderSettingsView } from "@raspberrycode/services";
import {
  MAX_COMPACT_THRESHOLD_PERCENT,
  MIN_COMPACT_THRESHOLD_PERCENT,
  MIN_COMPACT_THRESHOLD_TOKENS,
  type CompactThresholdMode,
  type CompactThresholdModelOverride,
  type CompactThresholdRule,
  type CompactThresholdSettings,
} from "@raspberrycode/shared";
import {
  TID_SETTINGS_COMPACT_THRESHOLD_ADD_MODEL_SELECT,
  TID_SETTINGS_COMPACT_THRESHOLD_MODE_SELECT,
  TID_SETTINGS_COMPACT_THRESHOLD_MODEL_MODE_SELECT,
  TID_SETTINGS_COMPACT_THRESHOLD_MODEL_REMOVE,
  TID_SETTINGS_COMPACT_THRESHOLD_MODEL_VALUE_INPUT,
  TID_SETTINGS_COMPACT_THRESHOLD_VALUE_INPUT,
} from "@raspberrycode/shared/test-ids";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.js";
import { toast } from "@/components/ui/toast.js";
import { useProviderSettingsServiceView } from "@/hooks/useProviderSettingsView.js";
import { useRaspberryCodeIntl } from "@/i18n/IntlProvider.js";
import { logger } from "@/logger.js";
import { SettingsGroupCard, SettingsRow } from "@/settings/SettingsPageParts.js";

const DEFAULT_UI_TOKEN_THRESHOLD = 166_000;
const DEFAULT_UI_PERCENT_THRESHOLD = 80;
const DEFAULT_MODEL_OVERRIDE_PERCENT = 80;

export interface CompactThresholdModelOption {
  providerId: string;
  providerName: string;
  modelId: string;
  contextWindow: number;
  maxOutputTokens?: number;
}

export type CompactThresholdRuleValidation =
  | "ok"
  | "tokens-below-min"
  | "tokens-exceed-context"
  | "percent-out-of-range";

export function normalizeCompactThresholdSettings(
  value: CompactThresholdSettings | undefined,
): CompactThresholdSettings {
  return {
    default: value?.default ?? { mode: "default" },
    byModel: value?.byModel
      ? value.byModel.map((entry) => ({ ...entry, rule: { ...entry.rule } }))
      : [],
  };
}

export function toCompactThresholdSavePayload(
  settings: CompactThresholdSettings,
): CompactThresholdSettings {
  const payload: CompactThresholdSettings = {};
  if (settings.default && settings.default.mode !== "default") {
    payload.default = settings.default;
  }
  const byModel = (settings.byModel ?? []).filter((entry) => entry.rule.mode !== "default");
  if (byModel.length > 0) {
    payload.byModel = byModel;
  }
  return payload;
}

export function validateCompactThresholdRuleForModel(
  rule: CompactThresholdRule,
  model: { contextWindow: number },
): CompactThresholdRuleValidation {
  if (rule.mode === "default") return "ok";
  if (rule.mode === "tokens") {
    if (rule.tokens < MIN_COMPACT_THRESHOLD_TOKENS) return "tokens-below-min";
    if (rule.tokens >= model.contextWindow) return "tokens-exceed-context";
    return "ok";
  }
  if (
    rule.percent < MIN_COMPACT_THRESHOLD_PERCENT ||
    rule.percent > MAX_COMPACT_THRESHOLD_PERCENT
  ) {
    return "percent-out-of-range";
  }
  return "ok";
}

export function flattenCompactThresholdModelOptions(
  view: ProviderSettingsView,
): CompactThresholdModelOption[] {
  const options: CompactThresholdModelOption[] = [];
  for (const provider of view.providers) {
    const providerName = provider.providerName?.trim() || provider.providerId;
    for (const model of provider.models) {
      const contextWindow = model.effectiveConfig.properties?.contextWindow;
      if (!contextWindow || !Number.isFinite(contextWindow) || contextWindow <= 0) continue;
      options.push({
        providerId: provider.providerId,
        providerName,
        modelId: model.modelId,
        contextWindow,
        maxOutputTokens: model.effectiveConfig.optionSpecs?.maxOutputTokens?.max ?? undefined,
      });
    }
  }
  return options;
}

export function upsertCompactThresholdModelOverride(
  settings: CompactThresholdSettings,
  override: CompactThresholdModelOverride,
): CompactThresholdSettings {
  const byModel = [...(settings.byModel ?? [])];
  const index = byModel.findIndex(
    (entry) => entry.providerId === override.providerId && entry.modelId === override.modelId,
  );
  if (index >= 0) {
    byModel[index] = override;
  } else {
    byModel.push(override);
  }
  return { ...settings, byModel };
}

export function removeCompactThresholdModelOverride(
  settings: CompactThresholdSettings,
  providerId: string,
  modelId: string,
): CompactThresholdSettings {
  return {
    ...settings,
    byModel: (settings.byModel ?? []).filter(
      (entry) => !(entry.providerId === providerId && entry.modelId === modelId),
    ),
  };
}

export function formatCompactThresholdModelLabel(providerName: string, modelId: string): string {
  return `${providerName} / ${modelId}`;
}

function modelOptionKey(providerId: string, modelId: string): string {
  return `${providerId}\u0000${modelId}`;
}

function encodeModelOptionValue(option: { providerId: string; modelId: string }): string {
  return JSON.stringify([option.providerId, option.modelId]);
}

function decodeModelOptionValue(
  value: string,
): { providerId: string; modelId: string } | undefined {
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      Array.isArray(parsed) &&
      typeof parsed[0] === "string" &&
      typeof parsed[1] === "string"
    ) {
      return { providerId: parsed[0], modelId: parsed[1] };
    }
  } catch {
    // 非法选项值按未选择处理。
  }
  return undefined;
}

function groupModelOptionsByProvider(options: CompactThresholdModelOption[]): Array<{
  providerId: string;
  providerName: string;
  models: CompactThresholdModelOption[];
}> {
  const groups = new Map<
    string,
    { providerId: string; providerName: string; models: CompactThresholdModelOption[] }
  >();
  for (const option of options) {
    const existing = groups.get(option.providerId);
    if (existing) {
      existing.models.push(option);
    } else {
      groups.set(option.providerId, {
        providerId: option.providerId,
        providerName: option.providerName,
        models: [option],
      });
    }
  }
  return [...groups.values()];
}

function CompactThresholdValueInput({
  mode,
  tokens,
  percent,
  onCommitTokens,
  onCommitPercent,
  testId,
  ariaLabel,
  placeholder,
}: {
  mode: "tokens" | "percent";
  tokens?: number;
  percent?: number;
  onCommitTokens?: (tokens: number) => void;
  onCommitPercent?: (percent: number) => void;
  testId: string;
  ariaLabel: string;
  placeholder: string;
}) {
  const { intl } = useRaspberryCodeIntl();
  const currentValue = mode === "tokens" ? String(tokens ?? "") : String(percent ?? "");
  const [draftValue, setDraftValue] = useState(currentValue);
  const [error, setError] = useState<string | undefined>(undefined);

  useEffect(() => {
    setDraftValue(currentValue);
    setError(undefined);
  }, [currentValue]);

  const commit = (rawValue: string) => {
    const parsed = Number.parseInt(rawValue, 10);
    if (mode === "tokens") {
      if (!Number.isFinite(parsed) || parsed < MIN_COMPACT_THRESHOLD_TOKENS) {
        setDraftValue(currentValue);
        setError(
          intl.formatMessage(
            { id: "settings.compactThreshold.invalidTokens" },
            { min: MIN_COMPACT_THRESHOLD_TOKENS },
          ),
        );
        return;
      }
      setError(undefined);
      onCommitTokens?.(parsed);
      return;
    }
    if (
      !Number.isFinite(parsed) ||
      parsed < MIN_COMPACT_THRESHOLD_PERCENT ||
      parsed > MAX_COMPACT_THRESHOLD_PERCENT
    ) {
      setDraftValue(currentValue);
      setError(intl.formatMessage({ id: "settings.compactThreshold.invalidPercent" }));
      return;
    }
    setError(undefined);
    onCommitPercent?.(parsed);
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <Input
        type="number"
        size="lg"
        min={mode === "tokens" ? MIN_COMPACT_THRESHOLD_TOKENS : MIN_COMPACT_THRESHOLD_PERCENT}
        max={mode === "percent" ? MAX_COMPACT_THRESHOLD_PERCENT : undefined}
        step={mode === "tokens" ? 1000 : 1}
        value={draftValue}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={error ? true : undefined}
        data-testid={testId}
        onChange={(event) => {
          setDraftValue(event.currentTarget.value);
          setError(undefined);
        }}
        onBlur={(event) => commit(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            setDraftValue(currentValue);
            setError(undefined);
          }
        }}
        className="w-[180px]"
      />
      {error ? (
        <p className="max-w-[280px] text-right text-ui-sm leading-5 text-destructive">{error}</p>
      ) : null}
    </div>
  );
}

function CompactThresholdModelOverrideRow({
  override,
  model,
  onRuleChange,
  onRemove,
}: {
  override: CompactThresholdModelOverride;
  model?: CompactThresholdModelOption;
  onRuleChange: (rule: CompactThresholdRule) => void;
  onRemove: () => void;
}) {
  const { intl } = useRaspberryCodeIntl();
  const label = model
    ? formatCompactThresholdModelLabel(model.providerName, model.modelId)
    : formatCompactThresholdModelLabel(override.providerId, override.modelId);
  const validation = model ? validateCompactThresholdRuleForModel(override.rule, model) : "ok";
  const description = !model
    ? intl.formatMessage({ id: "settings.compactThreshold.modelUnavailable" })
    : validation === "tokens-exceed-context"
      ? intl.formatMessage(
          { id: "settings.compactThreshold.tokensExceedContext" },
          { contextWindow: model.contextWindow.toLocaleString() },
        )
      : undefined;

  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="truncate text-ui-base font-medium text-foreground">{label}</div>
        {description ? (
          <div className="mt-1 text-ui-sm leading-5 text-foreground-subtle">{description}</div>
        ) : null}
      </div>
      <Select
        value={override.rule.mode}
        onValueChange={(value) => {
          const mode = value as CompactThresholdMode;
          if (mode === "default") {
            onRemove();
            return;
          }
          if (mode === "tokens") {
            onRuleChange({
              mode: "tokens",
              tokens:
                override.rule.mode === "tokens"
                  ? override.rule.tokens
                  : DEFAULT_UI_TOKEN_THRESHOLD,
            });
            return;
          }
          onRuleChange({
            mode: "percent",
            percent:
              override.rule.mode === "percent"
                ? override.rule.percent
                : DEFAULT_MODEL_OVERRIDE_PERCENT,
          });
        }}
      >
        <SelectTrigger
          size="lg"
          className="w-[150px] min-w-0 justify-between"
          data-testid={TID_SETTINGS_COMPACT_THRESHOLD_MODEL_MODE_SELECT}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="default">
            {intl.formatMessage({ id: "settings.compactThreshold.followGlobal" })}
          </SelectItem>
          <SelectItem value="tokens">
            {intl.formatMessage({ id: "settings.compactThreshold.mode.tokens" })}
          </SelectItem>
          <SelectItem value="percent">
            {intl.formatMessage({ id: "settings.compactThreshold.mode.percent" })}
          </SelectItem>
        </SelectContent>
      </Select>
      {override.rule.mode === "tokens" ? (
        <CompactThresholdValueInput
          mode="tokens"
          tokens={override.rule.tokens}
          onCommitTokens={(tokens) => onRuleChange({ mode: "tokens", tokens })}
          testId={TID_SETTINGS_COMPACT_THRESHOLD_MODEL_VALUE_INPUT}
          ariaLabel={intl.formatMessage({ id: "settings.compactThreshold.tokensLabel" })}
          placeholder={intl.formatMessage({ id: "settings.compactThreshold.tokensPlaceholder" })}
        />
      ) : null}
      {override.rule.mode === "percent" ? (
        <CompactThresholdValueInput
          mode="percent"
          percent={override.rule.percent}
          onCommitPercent={(percent) => onRuleChange({ mode: "percent", percent })}
          testId={TID_SETTINGS_COMPACT_THRESHOLD_MODEL_VALUE_INPUT}
          ariaLabel={intl.formatMessage({ id: "settings.compactThreshold.percentLabel" })}
          placeholder={intl.formatMessage({ id: "settings.compactThreshold.percentPlaceholder" })}
        />
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label={intl.formatMessage({ id: "settings.compactThreshold.removeOverride" })}
        data-testid={TID_SETTINGS_COMPACT_THRESHOLD_MODEL_REMOVE}
        onClick={onRemove}
      >
        <XIcon className="size-4" />
      </Button>
    </div>
  );
}

function CompactThresholdModelOverrides({
  draft,
  commit,
  providerSettingsService,
}: {
  draft: CompactThresholdSettings;
  commit: (next: CompactThresholdSettings) => Promise<void>;
  providerSettingsService: IProviderSettingsService;
}) {
  const { intl } = useRaspberryCodeIntl();
  const providerSettingsRead = useProviderSettingsServiceView(providerSettingsService);
  const view =
    providerSettingsRead.state.status === "ready" ? providerSettingsRead.state.view : null;
  const modelOptions = useMemo(
    () => (view ? flattenCompactThresholdModelOptions(view) : []),
    [view],
  );
  const overrides = useMemo(() => draft.byModel ?? [], [draft.byModel]);
  const overriddenKeys = useMemo(
    () => new Set(overrides.map((entry) => modelOptionKey(entry.providerId, entry.modelId))),
    [overrides],
  );
  const availableModels = useMemo(
    () =>
      modelOptions.filter(
        (option) => !overriddenKeys.has(modelOptionKey(option.providerId, option.modelId)),
      ),
    [modelOptions, overriddenKeys],
  );
  const groupedAvailableModels = useMemo(
    () => groupModelOptionsByProvider(availableModels),
    [availableModels],
  );
  const modelByKey = useMemo(() => {
    const map = new Map<string, CompactThresholdModelOption>();
    for (const option of modelOptions) {
      map.set(modelOptionKey(option.providerId, option.modelId), option);
    }
    return map;
  }, [modelOptions]);
  const [addSelection, setAddSelection] = useState<string | undefined>(undefined);

  return (
    <SettingsGroupCard>
      <SettingsRow
        label={intl.formatMessage({ id: "settings.compactThreshold.modelOverrides" })}
        description={intl.formatMessage({
          id: "settings.compactThreshold.modelOverridesDescription",
        })}
        controlLayout="wide"
        control={
          <Select
            value={addSelection}
            onValueChange={(value) => {
              const decoded = decodeModelOptionValue(value);
              if (!decoded) return;
              const option = modelOptions.find(
                (candidate) =>
                  candidate.providerId === decoded.providerId &&
                  candidate.modelId === decoded.modelId,
              );
              if (!option) return;
              setAddSelection(undefined);
              void commit(
                upsertCompactThresholdModelOverride(draft, {
                  providerId: option.providerId,
                  modelId: option.modelId,
                  rule: { mode: "percent", percent: DEFAULT_MODEL_OVERRIDE_PERCENT },
                }),
              );
            }}
          >
            <SelectTrigger
              size="lg"
              className="w-[260px] min-w-0 justify-between"
              data-testid={TID_SETTINGS_COMPACT_THRESHOLD_ADD_MODEL_SELECT}
            >
              <SelectValue
                placeholder={intl.formatMessage({
                  id: "settings.compactThreshold.addModelOverride",
                })}
              />
            </SelectTrigger>
            <SelectContent>
              {groupedAvailableModels.length === 0 ? (
                <SelectItem value="__empty__" disabled>
                  {intl.formatMessage({ id: "settings.compactThreshold.modelsEmpty" })}
                </SelectItem>
              ) : (
                groupedAvailableModels.map((group) => (
                  <SelectGroup key={group.providerId}>
                    <SelectLabel>{group.providerName}</SelectLabel>
                    {group.models.map((option) => (
                      <SelectItem
                        key={encodeModelOptionValue(option)}
                        value={encodeModelOptionValue(option)}
                      >
                        {option.modelId}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))
              )}
            </SelectContent>
          </Select>
        }
      />
      {overrides.length === 0 ? (
        <div className="border-t border-border px-4 py-3 text-ui-sm leading-5 text-foreground-subtle">
          {intl.formatMessage({ id: "settings.compactThreshold.modelOverridesEmpty" })}
        </div>
      ) : (
        overrides.map((override) => (
          <CompactThresholdModelOverrideRow
            key={modelOptionKey(override.providerId, override.modelId)}
            override={override}
            model={modelByKey.get(modelOptionKey(override.providerId, override.modelId))}
            onRuleChange={(rule) => {
              void commit(upsertCompactThresholdModelOverride(draft, { ...override, rule }));
            }}
            onRemove={() => {
              void commit(
                removeCompactThresholdModelOverride(
                  draft,
                  override.providerId,
                  override.modelId,
                ),
              );
            }}
          />
        ))
      )}
    </SettingsGroupCard>
  );
}

export function CompactThresholdSetting({
  value,
  onChange,
  providerSettingsService,
}: {
  value?: CompactThresholdSettings;
  onChange: (next: CompactThresholdSettings) => Promise<void>;
  providerSettingsService?: IProviderSettingsService;
}) {
  const { intl } = useRaspberryCodeIntl();
  const [draft, setDraft] = useState<CompactThresholdSettings>(() =>
    normalizeCompactThresholdSettings(value),
  );

  useEffect(() => {
    setDraft(normalizeCompactThresholdSettings(value));
  }, [value]);

  const commit = useCallback(
    async (next: CompactThresholdSettings) => {
      const normalized = normalizeCompactThresholdSettings(next);
      setDraft(normalized);
      try {
        await onChange(toCompactThresholdSavePayload(normalized));
      } catch (error) {
        setDraft(normalizeCompactThresholdSettings(value));
        logger.warn("[settings] 保存上下文压缩阈值失败", { error: String(error) });
        toast(intl.formatMessage({ id: "settings.compactThreshold.saveError" }));
      }
    },
    [intl, onChange, value],
  );

  const mode = draft.default?.mode ?? "default";

  const handleModeChange = (nextMode: CompactThresholdMode) => {
    if (nextMode === "default") {
      void commit({ ...draft, default: { mode: "default" } });
      return;
    }
    if (nextMode === "tokens") {
      const tokens =
        draft.default?.mode === "tokens" ? draft.default.tokens : DEFAULT_UI_TOKEN_THRESHOLD;
      void commit({ ...draft, default: { mode: "tokens", tokens } });
      return;
    }
    const percent =
      draft.default?.mode === "percent" ? draft.default.percent : DEFAULT_UI_PERCENT_THRESHOLD;
    void commit({ ...draft, default: { mode: "percent", percent } });
  };

  return (
    <div className="space-y-4">
      <SettingsGroupCard>
        <SettingsRow
          searchId="settings.compactThreshold"
          label={intl.formatMessage({ id: "settings.compactThreshold.title" })}
          description={intl.formatMessage({ id: "settings.compactThreshold.description" })}
          controlLayout="wide"
          control={
            <Select
              value={mode}
              onValueChange={(nextMode) => handleModeChange(nextMode as CompactThresholdMode)}
            >
              <SelectTrigger
                size="lg"
                className="w-[260px] min-w-0 justify-between"
                data-testid={TID_SETTINGS_COMPACT_THRESHOLD_MODE_SELECT}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="default">
                  {intl.formatMessage({ id: "settings.compactThreshold.mode.default" })}
                </SelectItem>
                <SelectItem value="tokens">
                  {intl.formatMessage({ id: "settings.compactThreshold.mode.tokens" })}
                </SelectItem>
                <SelectItem value="percent">
                  {intl.formatMessage({ id: "settings.compactThreshold.mode.percent" })}
                </SelectItem>
              </SelectContent>
            </Select>
          }
        />
        {mode === "tokens" ? (
          <SettingsRow
            label={intl.formatMessage({ id: "settings.compactThreshold.tokensLabel" })}
            description={intl.formatMessage({ id: "settings.compactThreshold.tokensHint" })}
            controlLayout="wide"
            control={
              <CompactThresholdValueInput
                mode="tokens"
                tokens={draft.default?.mode === "tokens" ? draft.default.tokens : undefined}
                onCommitTokens={(tokens) => {
                  void commit({ ...draft, default: { mode: "tokens", tokens } });
                }}
                testId={TID_SETTINGS_COMPACT_THRESHOLD_VALUE_INPUT}
                ariaLabel={intl.formatMessage({ id: "settings.compactThreshold.tokensLabel" })}
                placeholder={intl.formatMessage({
                  id: "settings.compactThreshold.tokensPlaceholder",
                })}
              />
            }
          />
        ) : null}
        {mode === "percent" ? (
          <SettingsRow
            label={intl.formatMessage({ id: "settings.compactThreshold.percentLabel" })}
            description={intl.formatMessage({ id: "settings.compactThreshold.percentHint" })}
            controlLayout="wide"
            control={
              <CompactThresholdValueInput
                mode="percent"
                percent={draft.default?.mode === "percent" ? draft.default.percent : undefined}
                onCommitPercent={(percent) => {
                  void commit({ ...draft, default: { mode: "percent", percent } });
                }}
                testId={TID_SETTINGS_COMPACT_THRESHOLD_VALUE_INPUT}
                ariaLabel={intl.formatMessage({ id: "settings.compactThreshold.percentLabel" })}
                placeholder={intl.formatMessage({
                  id: "settings.compactThreshold.percentPlaceholder",
                })}
              />
            }
          />
        ) : null}
      </SettingsGroupCard>
      {providerSettingsService ? (
        <CompactThresholdModelOverrides
          draft={draft}
          commit={commit}
          providerSettingsService={providerSettingsService}
        />
      ) : null}
    </div>
  );
}
