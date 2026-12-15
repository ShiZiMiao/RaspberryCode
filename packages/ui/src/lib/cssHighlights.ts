/**
 * CSS Custom Highlight API 的最小封装。
 * 代码预览的命中位于 @pierre/diffs 的 Shadow DOM 中，Range 仍注册在 document 级
 * HighlightRegistry；::highlight() 样式由各 Shadow Root 自己的样式表解析。
 */
export interface CssHighlightRegistry {
  set(name: string, highlight: unknown): void;
  delete(name: string): void;
}

export interface CssHighlightSupport {
  registry: CssHighlightRegistry;
  Highlight: new (...ranges: Range[]) => unknown;
}

export function getCssHighlightSupport(): CssHighlightSupport | null {
  if (typeof window === "undefined" || typeof CSS === "undefined") {
    return null;
  }
  const registry = (CSS as unknown as { highlights?: CssHighlightRegistry }).highlights;
  const Highlight = (window as unknown as { Highlight?: CssHighlightSupport["Highlight"] })
    .Highlight;
  return registry && Highlight ? { registry, Highlight } : null;
}
