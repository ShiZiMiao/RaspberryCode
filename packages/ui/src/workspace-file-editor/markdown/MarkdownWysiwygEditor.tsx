/**
 * Markdown 可视化编辑器（Lexical）。
 * 草稿仍由 useWorkspaceFileEditor 持有：编辑器只负责 Markdown ↔ Lexical 往返，
 * 每次内容变化序列化回 Markdown 交给上层，保存/冲突/脏状态沿用统一链路。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { RichTextPlugin } from "@lexical/react/LexicalRichTextPlugin";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { ListPlugin } from "@lexical/react/LexicalListPlugin";
import { CheckListPlugin } from "@lexical/react/LexicalCheckListPlugin";
import { LinkPlugin } from "@lexical/react/LexicalLinkPlugin";
import { TablePlugin } from "@lexical/react/LexicalTablePlugin";
import { MarkdownShortcutPlugin } from "@lexical/react/LexicalMarkdownShortcutPlugin";
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $convertFromMarkdownString, $convertToMarkdownString } from "@lexical/markdown";
import { HeadingNode, QuoteNode } from "@lexical/rich-text";
import { ListItemNode, ListNode } from "@lexical/list";
import { LinkNode } from "@lexical/link";
import { TableCellNode, TableNode, TableRowNode } from "@lexical/table";
import { CodeHighlightNode, CodeNode } from "@lexical/code-core";
import {
  $getSelection,
  $isRangeSelection,
  CAN_REDO_COMMAND,
  CAN_UNDO_COMMAND,
  FORMAT_TEXT_COMMAND,
  REDO_COMMAND,
  UNDO_COMMAND,
  type EditorState,
  type ElementNode,
  type LexicalEditor,
  type TextFormatType,
} from "lexical";
import { $setBlocksType } from "@lexical/selection";
import { $createHeadingNode, $createQuoteNode, type HeadingTagType } from "@lexical/rich-text";
import { $createCodeNode } from "@lexical/code-core";
import {
  INSERT_CHECK_LIST_COMMAND,
  INSERT_ORDERED_LIST_COMMAND,
  INSERT_UNORDERED_LIST_COMMAND,
} from "@lexical/list";
import { TOGGLE_LINK_COMMAND } from "@lexical/link";
import { INSERT_TABLE_COMMAND } from "@lexical/table";
import {
  Bold,
  Code,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link as LinkIcon,
  List,
  ListChecks,
  ListOrdered,
  Quote,
  Redo2,
  SquareCode,
  Strikethrough,
  Table as TableIcon,
  Undo2,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import { cn } from "@/components/lib/utils.js";
import { useRaspberryCodeIntl } from "@/i18n/IntlProvider.js";
import { logger } from "@/logger.js";
import { TID_WORKSPACE_MARKDOWN_EDITOR } from "@raspberrycode/shared/test-ids";
import { MARKDOWN_TRANSFORMERS } from "./markdownTransformers.js";

const MARKDOWN_EDITOR_THEME = {
  paragraph: "mb-2 last:mb-0",
  heading: {
    h1: "mb-3 mt-4 text-2xl font-semibold first:mt-0",
    h2: "mb-2 mt-3 text-xl font-semibold first:mt-0",
    h3: "mb-2 mt-3 text-lg font-semibold first:mt-0",
    h4: "mb-1 mt-2 text-base font-semibold first:mt-0",
    h5: "mb-1 mt-2 text-sm font-semibold first:mt-0",
    h6: "mb-1 mt-2 text-sm font-semibold first:mt-0",
  },
  quote: "my-2 border-l-2 border-border pl-3 text-foreground-subtle",
  list: {
    ul: "my-2 list-disc pl-5",
    ol: "my-2 list-decimal pl-5",
    listitem: "my-0.5",
    checklist: "my-2 list-none pl-0",
    listitemChecked: "line-through text-foreground-subtle",
    listitemUnchecked: "",
    nested: { listitem: "list-none" },
  },
  link: "text-primary underline underline-offset-2",
  text: {
    bold: "font-semibold",
    italic: "italic",
    strikethrough: "line-through",
    underline: "underline",
    code: "rounded bg-surface-hover px-1 py-0.5 font-mono text-ui-sm",
  },
  code: "my-2 block overflow-x-auto rounded-lg bg-surface-hover p-3 font-mono text-ui-sm",
  table: "my-3 w-full border-collapse text-ui-base",
  tableRow: "",
  tableCell: "border border-border px-2 py-1 align-top",
  tableCellHeader: "border border-border bg-surface-hover px-2 py-1 text-left font-semibold",
  tableSelection: "bg-selected",
};

const MARKDOWN_EDITOR_NODES = [
  HeadingNode,
  QuoteNode,
  ListNode,
  ListItemNode,
  LinkNode,
  TableNode,
  TableRowNode,
  TableCellNode,
  CodeNode,
  CodeHighlightNode,
];

export interface MarkdownWysiwygEditorProps {
  initialContent: string;
  readOnly?: boolean;
  onChange: (markdown: string) => void;
}

export function MarkdownWysiwygEditor({
  initialContent,
  readOnly = false,
  onChange,
}: MarkdownWysiwygEditorProps) {
  const { intl } = useRaspberryCodeIntl();
  // 草稿每次变化都会回传父级；initialConfig 只能使用挂载时的内容，避免重建编辑器。
  const initialContentRef = useRef(initialContent);
  const initialConfig = useMemo(
    () => ({
      namespace: "workspace-markdown-editor",
      theme: MARKDOWN_EDITOR_THEME,
      nodes: MARKDOWN_EDITOR_NODES,
      editable: !readOnly,
      editorState: () => {
        $convertFromMarkdownString(initialContentRef.current, MARKDOWN_TRANSFORMERS);
      },
      onError: (error: Error) => {
        logger.warn("[MarkdownWysiwygEditor] 编辑器错误", { error: error.message });
      },
    }),
    [readOnly],
  );
  return (
    <LexicalComposer initialConfig={initialConfig}>
      <div className="flex h-full min-h-0 flex-col" data-testid={TID_WORKSPACE_MARKDOWN_EDITOR}>
        <MarkdownEditorToolbar />
        <div className="relative min-h-0 flex-1 overflow-auto px-4 py-3">
          <RichTextPlugin
            contentEditable={
              <ContentEditable
                className="min-h-full text-ui-base leading-relaxed text-foreground outline-none"
                aria-label={intl.formatMessage({ id: "workspaceFileEditor.markdown.wysiwygLabel" })}
              />
            }
            placeholder={
              <div className="pointer-events-none absolute left-4 top-3 text-ui-base text-foreground-subtlest">
                {intl.formatMessage({ id: "workspaceFileEditor.markdown.placeholder" })}
              </div>
            }
            ErrorBoundary={MarkdownEditorErrorBoundary}
          />
          <HistoryPlugin />
          <ListPlugin />
          <CheckListPlugin />
          <LinkPlugin />
          <TablePlugin />
          <MarkdownShortcutPlugin transformers={MARKDOWN_TRANSFORMERS} />
          <OnChangePlugin
            ignoreSelectionChange
            onChange={(editorState: EditorState, editor: LexicalEditor) => {
              // 初始 Markdown 转换发生在编辑器初始化阶段，OnChangePlugin 会因
              // prevEditorState.isEmpty() 跳过它；这里不能再额外跳过第一次回调，
              // 否则用户打开编辑器后的第一次编辑（例如工具栏加粗）会丢失。
              // 中文输入法组合期间不序列化，避免把未确认的候选词写进草稿。
              if (editor.isComposing()) {
                return;
              }
              editorState.read(() => {
                onChange($convertToMarkdownString(MARKDOWN_TRANSFORMERS));
              });
            }}
          />
        </div>
      </div>
    </LexicalComposer>
  );
}

function MarkdownEditorErrorBoundary({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

function MarkdownEditorToolbar() {
  const { intl } = useRaspberryCodeIntl();
  const [editor] = useLexicalComposerContext();
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [linkInputOpen, setLinkInputOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");

  useEffect(() => {
    return editor.registerCommand(
      CAN_UNDO_COMMAND,
      (payload: boolean) => {
        setCanUndo(payload);
        return false;
      },
      1,
    );
  }, [editor]);

  useEffect(() => {
    return editor.registerCommand(
      CAN_REDO_COMMAND,
      (payload: boolean) => {
        setCanRedo(payload);
        return false;
      },
      1,
    );
  }, [editor]);

  const formatText = useCallback(
    (format: TextFormatType) => {
      editor.dispatchCommand(FORMAT_TEXT_COMMAND, format);
    },
    [editor],
  );

  const setBlock = useCallback(
    (create: () => ElementNode) => {
      editor.update(() => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) {
          return;
        }
        $setBlocksType(selection, create);
      });
    },
    [editor],
  );

  const setHeading = useCallback(
    (tag: HeadingTagType) => {
      setBlock(() => $createHeadingNode(tag));
    },
    [setBlock],
  );

  const insertTable = useCallback(() => {
    editor.dispatchCommand(INSERT_TABLE_COMMAND, {
      columns: "3",
      rows: "3",
      includeHeaders: true,
    });
  }, [editor]);

  const submitLink = useCallback(() => {
    const url = linkUrl.trim();
    if (!url) {
      setLinkInputOpen(false);
      return;
    }
    editor.dispatchCommand(TOGGLE_LINK_COMMAND, url);
    setLinkInputOpen(false);
    setLinkUrl("");
  }, [editor, linkUrl]);

  const toolbarButtonClass =
    "size-7 shrink-0 rounded-md text-foreground-subtle hover:bg-surface-hover hover:text-foreground";

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-0.5 border-b border-border px-2 py-1">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={toolbarButtonClass}
        aria-label={intl.formatMessage({ id: "workspaceFileEditor.markdown.undo" })}
        title={intl.formatMessage({ id: "workspaceFileEditor.markdown.undo" })}
        disabled={!canUndo}
        onClick={() => editor.dispatchCommand(UNDO_COMMAND, undefined)}
      >
        <Undo2 className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={toolbarButtonClass}
        aria-label={intl.formatMessage({ id: "workspaceFileEditor.markdown.redo" })}
        title={intl.formatMessage({ id: "workspaceFileEditor.markdown.redo" })}
        disabled={!canRedo}
        onClick={() => editor.dispatchCommand(REDO_COMMAND, undefined)}
      >
        <Redo2 className="size-3.5" />
      </Button>
      <ToolbarDivider />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={toolbarButtonClass}
        aria-label={intl.formatMessage({ id: "workspaceFileEditor.markdown.heading1" })}
        title={intl.formatMessage({ id: "workspaceFileEditor.markdown.heading1" })}
        onClick={() => setHeading("h1")}
      >
        <Heading1 className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={toolbarButtonClass}
        aria-label={intl.formatMessage({ id: "workspaceFileEditor.markdown.heading2" })}
        title={intl.formatMessage({ id: "workspaceFileEditor.markdown.heading2" })}
        onClick={() => setHeading("h2")}
      >
        <Heading2 className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={toolbarButtonClass}
        aria-label={intl.formatMessage({ id: "workspaceFileEditor.markdown.heading3" })}
        title={intl.formatMessage({ id: "workspaceFileEditor.markdown.heading3" })}
        onClick={() => setHeading("h3")}
      >
        <Heading3 className="size-3.5" />
      </Button>
      <ToolbarDivider />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={toolbarButtonClass}
        aria-label={intl.formatMessage({ id: "workspaceFileEditor.markdown.bold" })}
        title={intl.formatMessage({ id: "workspaceFileEditor.markdown.bold" })}
        onClick={() => formatText("bold")}
      >
        <Bold className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={toolbarButtonClass}
        aria-label={intl.formatMessage({ id: "workspaceFileEditor.markdown.italic" })}
        title={intl.formatMessage({ id: "workspaceFileEditor.markdown.italic" })}
        onClick={() => formatText("italic")}
      >
        <Italic className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={toolbarButtonClass}
        aria-label={intl.formatMessage({ id: "workspaceFileEditor.markdown.strikethrough" })}
        title={intl.formatMessage({ id: "workspaceFileEditor.markdown.strikethrough" })}
        onClick={() => formatText("strikethrough")}
      >
        <Strikethrough className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={toolbarButtonClass}
        aria-label={intl.formatMessage({ id: "workspaceFileEditor.markdown.inlineCode" })}
        title={intl.formatMessage({ id: "workspaceFileEditor.markdown.inlineCode" })}
        onClick={() => formatText("code")}
      >
        <Code className="size-3.5" />
      </Button>
      <ToolbarDivider />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={toolbarButtonClass}
        aria-label={intl.formatMessage({ id: "workspaceFileEditor.markdown.bulletList" })}
        title={intl.formatMessage({ id: "workspaceFileEditor.markdown.bulletList" })}
        onClick={() => editor.dispatchCommand(INSERT_UNORDERED_LIST_COMMAND, undefined)}
      >
        <List className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={toolbarButtonClass}
        aria-label={intl.formatMessage({ id: "workspaceFileEditor.markdown.numberedList" })}
        title={intl.formatMessage({ id: "workspaceFileEditor.markdown.numberedList" })}
        onClick={() => editor.dispatchCommand(INSERT_ORDERED_LIST_COMMAND, undefined)}
      >
        <ListOrdered className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={toolbarButtonClass}
        aria-label={intl.formatMessage({ id: "workspaceFileEditor.markdown.taskList" })}
        title={intl.formatMessage({ id: "workspaceFileEditor.markdown.taskList" })}
        onClick={() => editor.dispatchCommand(INSERT_CHECK_LIST_COMMAND, undefined)}
      >
        <ListChecks className="size-3.5" />
      </Button>
      <ToolbarDivider />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={toolbarButtonClass}
        aria-label={intl.formatMessage({ id: "workspaceFileEditor.markdown.quote" })}
        title={intl.formatMessage({ id: "workspaceFileEditor.markdown.quote" })}
        onClick={() => setBlock(() => $createQuoteNode())}
      >
        <Quote className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={toolbarButtonClass}
        aria-label={intl.formatMessage({ id: "workspaceFileEditor.markdown.codeBlock" })}
        title={intl.formatMessage({ id: "workspaceFileEditor.markdown.codeBlock" })}
        onClick={() => setBlock(() => $createCodeNode())}
      >
        <SquareCode className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={toolbarButtonClass}
        aria-label={intl.formatMessage({ id: "workspaceFileEditor.markdown.table" })}
        title={intl.formatMessage({ id: "workspaceFileEditor.markdown.table" })}
        onClick={insertTable}
      >
        <TableIcon className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={cn(toolbarButtonClass, linkInputOpen && "bg-selected text-foreground")}
        aria-label={intl.formatMessage({ id: "workspaceFileEditor.markdown.link" })}
        title={intl.formatMessage({ id: "workspaceFileEditor.markdown.link" })}
        onClick={() => setLinkInputOpen((current) => !current)}
      >
        <LinkIcon className="size-3.5" />
      </Button>
      {linkInputOpen ? (
        <Input
          autoFocus
          value={linkUrl}
          placeholder={intl.formatMessage({ id: "workspaceFileEditor.markdown.linkPlaceholder" })}
          className="ml-1 h-7 w-56"
          onChange={(event) => setLinkUrl(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) {
              return;
            }
            if (event.key === "Enter") {
              event.preventDefault();
              submitLink();
            }
            if (event.key === "Escape") {
              event.preventDefault();
              setLinkInputOpen(false);
            }
          }}
        />
      ) : null}
    </div>
  );
}

function ToolbarDivider() {
  return <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border" />;
}
