import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  HighlightStyle,
  bracketMatching,
  foldGutter,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import type { Extension } from "@codemirror/state";
import {
  EditorView,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";

export const workspaceFileEditorTheme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "var(--color-background)",
    color: "var(--color-foreground)",
    fontSize: "var(--text-ui-base)",
  },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    lineHeight: "1.6",
  },
  ".cm-content": {
    padding: "12px 0",
  },
  ".cm-gutters": {
    backgroundColor: "var(--color-surface)",
    color: "var(--color-foreground-subtlest)",
    border: "none",
  },
  ".cm-activeLine": {
    backgroundColor: "var(--color-surface-hover)",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "var(--color-surface-hover)",
    color: "var(--color-foreground-subtle)",
  },
  ".cm-selectionBackground, ::selection": {
    backgroundColor: "var(--color-selected)",
  },
  ".cm-cursor": {
    borderLeftColor: "var(--color-foreground)",
  },
  ".cm-searchMatch": {
    backgroundColor: "color-mix(in oklab, var(--color-warning) 30%, transparent)",
  },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "color-mix(in oklab, var(--color-warning) 50%, transparent)",
  },
  ".cm-panels": {
    backgroundColor: "var(--color-surface)",
    color: "var(--color-foreground)",
  },
  ".cm-tooltip": {
    backgroundColor: "var(--color-popover)",
    color: "var(--color-popover-foreground)",
    border: "1px solid var(--color-border)",
  },
});

const workspaceFileEditorHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: "#8b5cf6" },
  { tag: [tags.string, tags.special(tags.string)], color: "#16a34a" },
  { tag: [tags.number, tags.bool, tags.null], color: "#d97706" },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment],
    color: "var(--color-foreground-subtle)",
    fontStyle: "italic",
  },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    color: "#3b82f6",
  },
  { tag: [tags.typeName, tags.className, tags.namespace], color: "#06b6d4" },
  { tag: [tags.propertyName, tags.attributeName], color: "var(--color-foreground)" },
  { tag: [tags.operator, tags.punctuation], color: "var(--color-foreground-subtle)" },
  { tag: [tags.heading, tags.strong], fontWeight: "600" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.link, color: "#3b82f6", textDecoration: "underline" },
  { tag: tags.invalid, color: "var(--color-destructive)" },
]);

export const workspaceFileEditorBasicSetup: Extension = [
  lineNumbers(),
  highlightActiveLineGutter(),
  history(),
  foldGutter(),
  drawSelection(),
  dropCursor(),
  EditorView.lineWrapping,
  rectangularSelection(),
  crosshairCursor(),
  highlightActiveLine(),
  highlightSelectionMatches(),
  indentOnInput(),
  bracketMatching(),
  closeBrackets(),
  autocompletion(),
  syntaxHighlighting(workspaceFileEditorHighlightStyle),
  keymap.of([
    ...closeBracketsKeymap,
    ...defaultKeymap,
    ...searchKeymap,
    ...historyKeymap,
    ...completionKeymap,
    indentWithTab,
  ]),
];
