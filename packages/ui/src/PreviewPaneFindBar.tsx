import { ArrowDownIcon, ArrowUpIcon, SearchIcon, XIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import {
  TID_PREVIEW_FIND_CLOSE,
  TID_PREVIEW_FIND_COUNT,
  TID_PREVIEW_FIND_INPUT,
  TID_PREVIEW_FIND_NEXT,
  TID_PREVIEW_FIND_PREVIOUS,
} from "@raspberrycode/shared/test-ids";
import { Button } from "@/components/ui/button.js";
import { useRaspberryCodeIntl } from "@/i18n/IntlProvider.js";

/**
 * 文件内查找条：只负责输入、命中计数和导航，不持有查找状态。
 * 状态由 PreviewPane 持有，CodeViewer 负责高亮与定位。
 */
export function PreviewPaneFindBar({
  query,
  activeIndex,
  matchCount,
  focusRequestId,
  onQueryChange,
  onMove,
  onClose,
}: {
  query: string;
  activeIndex: number;
  matchCount: number;
  /** 每次外部请求打开查找时递增，用于重新聚焦并全选输入框。 */
  focusRequestId: number;
  onQueryChange: (query: string) => void;
  onMove: (direction: "previous" | "next") => void;
  onClose: () => void;
}) {
  const { intl } = useRaspberryCodeIntl();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusRequestId]);

  const previousLabel = intl.formatMessage({ id: "previewFind.previous" });
  const nextLabel = intl.formatMessage({ id: "previewFind.next" });
  const closeLabel = intl.formatMessage({ id: "previewFind.close" });
  const disabled = matchCount === 0;

  return (
    <div
      data-preview-find-bar=""
      className="flex h-9 shrink-0 items-center gap-1.5 border-b border-border bg-surface/30 px-2"
    >
      <SearchIcon className="size-3.5 shrink-0 text-foreground-subtle" aria-hidden="true" />
      <input
        ref={inputRef}
        type="search"
        value={query}
        data-testid={TID_PREVIEW_FIND_INPUT}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          } else if (event.key === "Enter") {
            event.preventDefault();
            onMove(event.shiftKey ? "previous" : "next");
          }
        }}
        placeholder={intl.formatMessage({ id: "previewFind.placeholder" })}
        aria-label={intl.formatMessage({ id: "previewFind.placeholder" })}
        className="min-w-0 flex-1 bg-transparent text-ui-sm text-foreground outline-none placeholder:text-foreground-subtlest [&::-webkit-search-cancel-button]:appearance-none"
      />
      <span
        data-testid={TID_PREVIEW_FIND_COUNT}
        className="w-12 shrink-0 text-center font-mono text-ui-xs tabular-nums text-foreground-subtle"
      >
        {matchCount > 0 ? `${activeIndex + 1}/${matchCount}` : "0/0"}
      </span>
      <span className="flex shrink-0 items-center gap-0.5 border-l border-border pl-1.5">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={disabled}
          data-testid={TID_PREVIEW_FIND_PREVIOUS}
          aria-label={previousLabel}
          title={previousLabel}
          onClick={() => onMove("previous")}
        >
          <ArrowUpIcon className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={disabled}
          data-testid={TID_PREVIEW_FIND_NEXT}
          aria-label={nextLabel}
          title={nextLabel}
          onClick={() => onMove("next")}
        >
          <ArrowDownIcon className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          data-testid={TID_PREVIEW_FIND_CLOSE}
          aria-label={closeLabel}
          title={closeLabel}
          onClick={onClose}
        >
          <XIcon className="size-3.5" />
        </Button>
      </span>
    </div>
  );
}
