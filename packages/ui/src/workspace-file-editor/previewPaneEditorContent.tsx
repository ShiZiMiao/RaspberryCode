import {
  Suspense,
  forwardRef,
  lazy,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentType,
  type RefAttributes,
} from "react";
import { Button } from "@/components/ui/button.js";
import { toast } from "@/components/ui/toast.js";
import { usePlatform } from "@/hooks/usePlatform.js";
import { useRaspberryCodeIntl } from "@/i18n/IntlProvider.js";
import { dispatchCodeCommentAddToChat } from "@/lib/codeCommentContext.js";
import { logger } from "@/logger.js";
import { TID_WORKSPACE_MARKDOWN_MODE_BAR } from "@raspberrycode/shared/test-ids";
import type {
  WorkspaceFileEditorFilePort,
  WorkspaceFileEditorHandle,
  WorkspaceFileEditorProps,
  WorkspaceFileEditorSelection,
  WorkspaceFileEditorSource,
  WorkspaceFileEditorWatcherPort,
} from "./contract.js";
import { saveWorkspaceFileEditorDraftAs } from "./saveDraftAs.js";
import { useWorkspaceFileEditor } from "./useWorkspaceFileEditor.js";
import {
  WorkspaceFileConflictDialog,
  WorkspaceFileExternalChangeBanner,
  WorkspaceFileReadOnlyNotice,
} from "./WorkspaceFileEditorDialogs.js";
import {
  getMarkdownWysiwygUnsupportedReason,
  type MarkdownWysiwygUnsupportedReason,
} from "./markdown/index.js";
import type { MarkdownWysiwygEditorProps } from "./markdown/MarkdownWysiwygEditor.js";

// CodeMirror 体积较大，只在首次进入编辑态时加载。
const LazyWorkspaceFileEditor = lazy(() =>
  import("./WorkspaceFileEditor.js").then((module) => ({
    default: module.WorkspaceFileEditor,
  })),
) as ComponentType<WorkspaceFileEditorProps & RefAttributes<WorkspaceFileEditorHandle>>;

// 可视化编辑器只在 Markdown 文件首次进入可视化模式时加载。
const LazyMarkdownWysiwygEditor = lazy(() =>
  import("./markdown/MarkdownWysiwygEditor.js").then((module) => ({
    default: module.MarkdownWysiwygEditor,
  })),
) as ComponentType<MarkdownWysiwygEditorProps>;

const MARKDOWN_FILE_PATH = /\.(?:md|markdown)$/i;

export const PreviewPaneEditorContent = forwardRef<
  WorkspaceFileEditorHandle,
  {
    tabId: string;
    source: WorkspaceFileEditorSource;
    fileService: WorkspaceFileEditorFilePort;
    fileWatcherService: WorkspaceFileEditorWatcherPort;
    onDirtyChange?: (dirty: boolean) => void;
    onSaved?: () => void;
  }
>(function PreviewPaneEditorContent(
  { tabId, source, fileService, fileWatcherService, onDirtyChange, onSaved },
  ref,
) {
  const { intl } = useRaspberryCodeIntl();
  const platform = usePlatform();
  const editor = useWorkspaceFileEditor({
    tabId,
    source,
    fileService,
    fileWatcherService,
    enabled: true,
  });
  const editorRef = useRef<WorkspaceFileEditorHandle | null>(null);
  // 用委托包装而不是直接返回 editorRef.current：懒加载编辑器首次挂载时 ref 还是 null，
  // 空依赖的 useImperativeHandle 会把 null 固化给父组件。
  useImperativeHandle(
    ref,
    () => ({
      focus: () => editorRef.current?.focus(),
      getContent: () => editorRef.current?.getContent() ?? "",
      setContent: (content) => editorRef.current?.setContent(content),
      isDirty: () => editorRef.current?.isDirty() ?? false,
      openSearch: () => editorRef.current?.openSearch(),
    }),
    [],
  );
  const state = editor.state;
  const isMarkdown = MARKDOWN_FILE_PATH.test(source.path);
  const [markdownMode, setMarkdownMode] = useState<"wysiwyg" | "source">("wysiwyg");
  const [unsupportedReason, setUnsupportedReason] =
    useState<MarkdownWysiwygUnsupportedReason | null>(null);
  const checkedPathRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isMarkdown || !state || checkedPathRef.current === source.path) {
      return;
    }
    // 只在首次加载该文件时判断；编辑过程中新增图片等结构不应把用户踢回源码模式。
    checkedPathRef.current = source.path;
    setUnsupportedReason(getMarkdownWysiwygUnsupportedReason(state.content));
  }, [isMarkdown, source.path, state]);

  useEffect(() => {
    onDirtyChange?.(state?.dirty ?? false);
  }, [onDirtyChange, state?.dirty]);

  if (!state || state.loading) {
    return (
      <div className="p-3 text-ui-base text-foreground-subtle">
        {intl.formatMessage({ id: "workspaceFileEditor.loading" })}
      </div>
    );
  }

  if (state.readOnly) {
    return <WorkspaceFileReadOnlyNotice reason={state.readOnlyReason} />;
  }

  const handleSaveAs = async () => {
    try {
      const result = await saveWorkspaceFileEditorDraftAs(platform, source, state.content);
      if (result.success && !result.canceled) {
        toast(
          intl.formatMessage({
            id: platform.canOpenLocalFiles ? "fileActions.saved" : "fileActions.downloadStarted",
          }),
        );
      }
    } catch (error) {
      logger.warn("[WorkspaceFileEditor] 另存为失败", {
        path: source.path,
        error: error instanceof Error ? error.message : String(error),
      });
      toast(intl.formatMessage({ id: "fileActions.saveAsFailed" }));
    }
  };

  const effectiveMarkdownMode = unsupportedReason ? "source" : markdownMode;
  const showWysiwyg = isMarkdown && effectiveMarkdownMode === "wysiwyg";

  const handleAiEditRequested = (
    selection: WorkspaceFileEditorSelection,
    instruction: string,
  ) => {
    // 复用现有 code comment → composer 链路：只发送路径、选区范围和选中文本，
    // 不新增 session/task 状态，也不把整份文件塞进对话。
    dispatchCodeCommentAddToChat({
      workspacePath: source.workspacePath,
      ...(source.workspaceIdentity ? { workspaceIdentity: source.workspaceIdentity } : {}),
      sourcePath: source.path,
      sourceTitle: source.title,
      selectedText: selection.text,
      comment: instruction,
      startLine: selection.startLine,
      endLine: selection.endLine,
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {state.externalChange ? (
        <WorkspaceFileExternalChangeBanner
          onReload={() => {
            editor.clearExternalChange();
            void editor.reload();
          }}
          onKeep={editor.clearExternalChange}
        />
      ) : null}
      {isMarkdown ? (
        <div
          className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-2 py-1"
          data-testid={TID_WORKSPACE_MARKDOWN_MODE_BAR}
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 rounded-md px-2 text-ui-sm"
            aria-pressed={effectiveMarkdownMode === "wysiwyg"}
            disabled={unsupportedReason !== null}
            onClick={() => setMarkdownMode("wysiwyg")}
          >
            {intl.formatMessage({ id: "workspaceFileEditor.markdown.wysiwyg" })}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 rounded-md px-2 text-ui-sm"
            aria-pressed={effectiveMarkdownMode === "source"}
            onClick={() => setMarkdownMode("source")}
          >
            {intl.formatMessage({ id: "workspaceFileEditor.markdown.source" })}
          </Button>
          {unsupportedReason ? (
            <span className="ml-1 text-ui-sm text-foreground-subtle">
              {intl.formatMessage(
                { id: "workspaceFileEditor.markdown.unsupported" },
                { reason: intl.formatMessage({ id: markdownUnsupportedReasonMessageId(unsupportedReason) }) },
              )}
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="min-h-0 flex-1">
        <Suspense
          fallback={
            <div className="p-3 text-ui-base text-foreground-subtle">
              {intl.formatMessage({ id: "workspaceFileEditor.loading" })}
            </div>
          }
        >
          {showWysiwyg ? (
            <LazyMarkdownWysiwygEditor
              initialContent={state.content}
              onChange={(markdown) => editor.setContent(markdown)}
            />
          ) : (
            <LazyWorkspaceFileEditor
              ref={editorRef}
              source={source}
              initialContent={state.content}
              revision={state.revision ?? { sizeBytes: 0 }}
              readOnly={state.readOnly}
              readOnlyReason={state.readOnlyReason}
              onChange={() => {
                editor.setContent(editorRef.current?.getContent() ?? "");
              }}
              onSaveRequested={() => {
                void editor.save().then((result) => {
                  if (result.written) {
                    onSaved?.();
                  }
                });
              }}
              onAiEditRequested={handleAiEditRequested}
            />
          )}
        </Suspense>
      </div>
      <WorkspaceFileConflictDialog
        open={state.conflict}
        onReload={() => {
          editor.clearConflict();
          void editor.reload();
        }}
        onSaveAs={() => {
          editor.clearConflict();
          void handleSaveAs();
        }}
        onCancel={editor.clearConflict}
      />
    </div>
  );
});

function markdownUnsupportedReasonMessageId(reason: MarkdownWysiwygUnsupportedReason): string {
  switch (reason) {
    case "frontmatter":
      return "workspaceFileEditor.markdown.unsupported.frontmatter";
    case "html-block":
      return "workspaceFileEditor.markdown.unsupported.htmlBlock";
    case "image":
      return "workspaceFileEditor.markdown.unsupported.image";
    case "footnote":
      return "workspaceFileEditor.markdown.unsupported.footnote";
    case "reference-link":
      return "workspaceFileEditor.markdown.unsupported.referenceLink";
  }
}
