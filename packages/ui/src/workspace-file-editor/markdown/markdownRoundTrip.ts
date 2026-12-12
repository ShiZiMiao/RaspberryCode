/**
 * Markdown 可视化编辑的安全边界。
 * Lexical 的 Markdown 往返只覆盖常见块级/行内结构；图片、HTML 块、frontmatter、
 * 脚注和引用式链接无法无损往返，检测到后回退源码模式，避免保存时丢内容。
 */
export type MarkdownWysiwygUnsupportedReason =
  | "frontmatter"
  | "html-block"
  | "image"
  | "footnote"
  | "reference-link";

const FRONTMATTER_START = /^---\s*$/;
const HTML_BLOCK_START = /^\s*<\/?[a-zA-Z][^>]*>/;
const AUTOLINK = /^\s*<https?:\/\/[^>]+>\s*$/;
const IMAGE = /!\[[^\]]*\]\([^)]*\)|!\[[^\]]*\]\[[^\]]*\]/;
const FOOTNOTE = /\[\^[^\]]+\]/;
const REFERENCE_LINK_DEFINITION = /^\s*\[[^\]]+\]:\s+\S+/;
const REFERENCE_LINK = /\[[^\]]+\]\[[^\]]*\]/;

/** 返回第一个无法无损往返的结构；null 表示可以进入可视化编辑。 */
export function getMarkdownWysiwygUnsupportedReason(
  markdown: string,
): MarkdownWysiwygUnsupportedReason | null {
  const lines = markdown.split(/\r?\n/);
  if (lines.length > 1 && FRONTMATTER_START.test(lines[0] ?? "")) {
    const closingIndex = lines.findIndex((line, index) => index > 0 && FRONTMATTER_START.test(line));
    if (closingIndex > 0) {
      return "frontmatter";
    }
  }
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }
    if (HTML_BLOCK_START.test(line) && !AUTOLINK.test(line)) {
      return "html-block";
    }
    if (IMAGE.test(line)) {
      return "image";
    }
    if (FOOTNOTE.test(line)) {
      return "footnote";
    }
    if (REFERENCE_LINK_DEFINITION.test(line) || REFERENCE_LINK.test(line)) {
      return "reference-link";
    }
  }
  return null;
}
