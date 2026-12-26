/**
 * 下一步输入预测建议条（spec：specs/next-input-suggestions.md）。
 *
 * 默认只展示 1 条最佳；多于 1 条时可展开更多、可忽略。
 * 点击建议条直接发送；「添加到对话框」把文本追加到输入框。
 * 无候选时返回 null，不占位。
 */
import { useState } from "react";
import { ArrowRight, ChevronDown, ChevronUp, MessageSquarePlus, X } from "lucide-react";
import {
  TID_V4_NEXT_INPUT_SUGGESTION,
  TID_V4_NEXT_INPUT_SUGGESTION_ADD,
  TID_V4_NEXT_INPUT_SUGGESTION_DISMISS,
  TID_V4_NEXT_INPUT_SUGGESTION_MORE,
  TID_V4_NEXT_INPUT_SUGGESTIONS,
  testId,
} from "@raspberrycode/shared/test-ids";
import { cn } from "@/components/lib/utils.js";
import { Button } from "@/components/ui/button.js";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip.js";
import { useRaspberryCodeIntl } from "@/i18n/IntlProvider.js";
import { resolveVisibleNextInputSuggestions } from "./contract.js";
import {
  useNextInputSuggestions,
  type UseNextInputSuggestionsParams,
} from "./useNextInputSuggestions.js";

export interface ConversationNextInputSuggestionsProps extends UseNextInputSuggestionsParams {
  onSend: (text: string) => void;
  onInsertToComposer: (text: string) => void;
}

export function ConversationNextInputSuggestions({
  onSend,
  onInsertToComposer,
  ...predictionParams
}: ConversationNextInputSuggestionsProps) {
  const { intl } = useRaspberryCodeIntl();
  const { candidates } = useNextInputSuggestions(predictionParams);
  const [expandedTurnKey, setExpandedTurnKey] = useState<string | null>(null);
  const [dismissedTurnKey, setDismissedTurnKey] = useState<string | null>(null);
  const turnKey = predictionParams.turnKey;
  if (candidates.length === 0 || (turnKey !== null && dismissedTurnKey === turnKey)) return null;

  const expanded = turnKey !== null && expandedTurnKey === turnKey;
  const visibleCandidates = resolveVisibleNextInputSuggestions(candidates, expanded);
  const hiddenCount = candidates.length - visibleCandidates.length;
  const addToComposerLabel = intl.formatMessage({
    id: "chat.nextInputSuggestions.addToComposer",
  });
  const sendLabel = intl.formatMessage({ id: "chat.nextInputSuggestions.send" });
  const moreLabel = intl.formatMessage({ id: "chat.nextInputSuggestions.more" });
  const lessLabel = intl.formatMessage({ id: "chat.nextInputSuggestions.less" });
  const dismissLabel = intl.formatMessage({ id: "chat.nextInputSuggestions.dismiss" });

  return (
    <TooltipProvider delayDuration={300} skipDelayDuration={0} disableHoverableContent>
      <div
        data-v4-next-input-suggestions="true"
        data-testid={TID_V4_NEXT_INPUT_SUGGESTIONS}
        className="flex flex-col gap-1.5"
      >
        <div
          className={cn(
            "flex gap-2",
            // 多条候选纵向排列，避免长文本横向挤压；单条保持行内。
            visibleCandidates.length > 1 ? "flex-col items-start" : "flex-row items-center",
          )}
        >
          {visibleCandidates.map((text, index) => (
            <div key={text} className="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 max-w-[280px] gap-1.5 rounded-full px-3 text-ui-sm font-normal"
                data-testid={testId(TID_V4_NEXT_INPUT_SUGGESTION, String(index))}
                aria-label={`${sendLabel}: ${text}`}
                onClick={() => onSend(text)}
              >
                <span className="min-w-0 truncate">{text}</span>
                <ArrowRight
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-foreground-subtle"
                />
              </Button>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="rounded-full opacity-70 transition-opacity hover:opacity-100 focus-visible:opacity-100"
                    data-testid={testId(TID_V4_NEXT_INPUT_SUGGESTION_ADD, String(index))}
                    aria-label={addToComposerLabel}
                    onClick={() => onInsertToComposer(text)}
                  >
                    <MessageSquarePlus aria-hidden="true" className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{addToComposerLabel}</TooltipContent>
              </Tooltip>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-1">
          {candidates.length > 1 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 gap-1 rounded-full px-2 text-ui-sm font-normal text-foreground-subtle"
              data-testid={TID_V4_NEXT_INPUT_SUGGESTION_MORE}
              aria-label={expanded ? lessLabel : moreLabel}
              onClick={() => setExpandedTurnKey(expanded ? null : turnKey)}
            >
              {expanded ? (
                <ChevronUp aria-hidden="true" className="size-3.5" />
              ) : (
                <ChevronDown aria-hidden="true" className="size-3.5" />
              )}
              <span>{expanded ? lessLabel : moreLabel}</span>
              {!expanded && hiddenCount > 0 ? (
                <span className="text-foreground-subtlest">+{hiddenCount}</span>
              ) : null}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="rounded-full text-foreground-subtle"
            data-testid={TID_V4_NEXT_INPUT_SUGGESTION_DISMISS}
            aria-label={dismissLabel}
            onClick={() => setDismissedTurnKey(turnKey)}
          >
            <X aria-hidden="true" className="size-3.5" />
          </Button>
        </div>
      </div>
    </TooltipProvider>
  );
}
