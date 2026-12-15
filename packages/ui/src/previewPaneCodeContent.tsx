import type { BundledLanguage, BundledTheme } from "shiki";
import type { Ref, UIEventHandler } from "react";
import { useState } from "react";
import { cn } from "@/components/lib/utils.js";
import { MermaidBlock } from "@/components/ai-elements/mermaid-block.js";
import { Switch } from "@/components/ui/switch.js";
import { CodeViewer } from "@/components/ui/code-viewer.js";
import type { CodeCommentLabels } from "@/components/ui/code-viewer.js";
import type { CodeFindMatch } from "@/lib/codeFind.js";
import { ControlHintTooltip } from "@/ControlHintTooltip.js";
import { useRaspberryCodeIntl } from "@/i18n/IntlProvider.js";
import type { CodePreviewSettings } from "@/store/index.js";
import type { CodeCommentPreview, CodeCommentRange } from "@/lib/codeCommentContext.js";
import { isMermaidLanguage } from "@/lib/mermaidLanguage.js";
import type { Theme } from "@/useTheme.js";

interface CodeContentProps {
  code: string;
  language: BundledLanguage;
  codePreviewSettings: CodePreviewSettings;
  codeTheme: BundledTheme;
  /** 应用主题（store 耦合剥离）：透传给 Mermaid 预览，缺省按 "system" 兜底。 */
  theme?: Theme;
  wrapLongLines: boolean;
  firstLineNumber?: number;
  comments?: readonly CodeCommentPreview[];
  topComment?: CodeCommentPreview | null;
  topCommentShowRange?: boolean;
  topCommentNotice?: string;
  focusedRange?: CodeCommentRange | null;
  focusedLineRanges?: readonly CodeCommentRange[] | null;
  focusRequestId?: string;
  onFocusRequestApplied?: (requestId: string) => void;
  enableLineSelection?: boolean;
  enableGutterUtility?: boolean;
  labels?: Partial<CodeCommentLabels>;
  onSubmitCodeComment?: (params: {
    range: CodeCommentRange;
    selectedText: string;
    comment: string;
  }) => void;
  onDeleteCodeComment?: (commentId: string) => void;
  onScroll?: UIEventHandler<HTMLDivElement>;
  scrollContainerRef?: Ref<HTMLDivElement>;
  className?: string;
  /** 标签页 CSV 预览启用 Shiki 自带彩虹语法；代码评审等带注释/定位的视图保持普通代码视图。 */
  rainbowCsv?: boolean;
  /** 文件内查找：命中列表与当前命中索引；缺省时不注册高亮。 */
  findQuery?: string;
  findMatches?: readonly CodeFindMatch[];
  findActiveIndex?: number;
}

/** 彩虹 CSV 开关：默认隐藏，悬浮或键盘聚焦时以 80% 透明度出现。 */
function RainbowCsvToggle({
  enabled,
  onEnabledChange,
  className,
}: {
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  className?: string;
}) {
  const { intl } = useRaspberryCodeIntl();
  const label = intl.formatMessage({ id: "codeBlock.rainbowCsv.toggle" });

  return (
    <ControlHintTooltip title={label} side="top">
      <span
        className={cn(
          "inline-flex shrink-0 items-center opacity-0 transition-opacity duration-150 hover:opacity-80 focus-within:opacity-80",
          className,
        )}
        data-rainbow-csv-toggle="true"
      >
        <Switch aria-label={label} checked={enabled} onCheckedChange={onEnabledChange} size="sm" />
      </span>
    </ControlHintTooltip>
  );
}

export function CodeContent({
  code,
  language,
  codePreviewSettings,
  codeTheme,
  theme,
  wrapLongLines,
  firstLineNumber,
  comments,
  topComment,
  topCommentShowRange,
  topCommentNotice,
  focusedRange,
  focusedLineRanges,
  focusRequestId,
  onFocusRequestApplied,
  enableLineSelection = false,
  enableGutterUtility = false,
  labels,
  onSubmitCodeComment,
  onDeleteCodeComment,
  onScroll,
  scrollContainerRef,
  className,
  rainbowCsv = false,
  findQuery,
  findMatches,
  findActiveIndex,
}: CodeContentProps) {
  const [rainbowCsvEnabled, setRainbowCsvEnabled] = useState(true);
  // CSV 彩虹列由 Shiki 的 csv 语法提供；关闭开关时退回 log 语法，保留同一份代码视图。
  const rainbowCsvAvailable = rainbowCsv && language === "csv";
  const viewerLanguage = rainbowCsvAvailable && !rainbowCsvEnabled ? "log" : language;

  if (isMermaidLanguage(language)) {
    return (
      <div
        ref={scrollContainerRef}
        className={cn("h-full w-full overflow-auto bg-background p-4", className)}
        onScroll={onScroll}
      >
        <MermaidBlock
          code={code}
          theme={theme}
          className="min-h-full rounded-xl border border-border"
        />
      </div>
    );
  }

  const codeViewer = (
    <CodeViewer
      code={code}
      language={viewerLanguage}
      showLineNumbers={codePreviewSettings.showLineNumbers}
      theme={codeTheme}
      wrapLongLines={wrapLongLines}
      fontSizePx={codePreviewSettings.fontSizePx}
      firstLineNumber={firstLineNumber}
      comments={comments}
      topComment={topComment}
      topCommentShowRange={topCommentShowRange}
      topCommentNotice={topCommentNotice}
      focusedRange={focusedRange}
      focusedLineRanges={focusedLineRanges}
      focusRequestId={focusRequestId}
      onFocusRequestApplied={onFocusRequestApplied}
      enableLineSelection={enableLineSelection}
      enableGutterUtility={enableGutterUtility}
      labels={labels}
      onSubmitCodeComment={onSubmitCodeComment}
      onDeleteCodeComment={onDeleteCodeComment}
      onScroll={onScroll}
      scrollContainerRef={scrollContainerRef}
      findQuery={findQuery}
      findMatches={findMatches}
      findActiveIndex={findActiveIndex}
      className={rainbowCsvAvailable ? "h-full w-full" : className}
    />
  );

  if (!rainbowCsvAvailable) {
    return codeViewer;
  }

  return (
    <div className={cn("relative h-full w-full", className)}>
      {codeViewer}
      {/* 开关必须留在代码视图之外：关闭后仍要能再次打开。 */}
      <RainbowCsvToggle
        className="absolute right-3 top-3 z-10"
        enabled={rainbowCsvEnabled}
        onEnabledChange={setRainbowCsvEnabled}
      />
    </div>
  );
}
