import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { openSearchPanel } from "@codemirror/search";
import { EditorView, keymap } from "@codemirror/view";
import { Sparkles } from "lucide-react";
import {
  TID_WORKSPACE_FILE_AI_EDIT_SEND,
  TID_WORKSPACE_FILE_AI_EDIT_TRIGGER,
  TID_WORKSPACE_FILE_EDITOR,
} from "@raspberrycode/shared/test-ids";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { useRaspberryCodeIntl } from "@/i18n/IntlProvider.js";
import type {
  WorkspaceFileEditorHandle,
  WorkspaceFileEditorProps,
  WorkspaceFileEditorSelection,
} from "./contract.js";
import { workspaceFileEditorBasicSetup, workspaceFileEditorTheme } from "./editorTheme.js";
import { loadWorkspaceFileEditorLanguage, resolveWorkspaceFileEditorLanguage } from "./language.js";

interface SelectionOverlayState {
  selection: WorkspaceFileEditorSelection;
  top: number;
  left: number;
}

export const WorkspaceFileEditor = forwardRef<WorkspaceFileEditorHandle, WorkspaceFileEditorProps>(
  function WorkspaceFileEditor(
    { source, initialContent, readOnly = false, onChange, onSaveRequested, onAiEditRequested },
    ref,
  ) {
    const { intl } = useRaspberryCodeIntl();
    const containerRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const languageCompartmentRef = useRef(new Compartment());
    const readOnlyCompartmentRef = useRef(new Compartment());
    const initialContentRef = useRef(initialContent);
    const readOnlyRef = useRef(readOnly);
    readOnlyRef.current = readOnly;
    const suppressChangeRef = useRef(false);
    const onSaveRequestedRef = useRef(onSaveRequested);
    const onChangeRef = useRef(onChange);
    const onAiEditRequestedRef = useRef(onAiEditRequested);
    const [selectionOverlay, setSelectionOverlay] = useState<SelectionOverlayState | null>(null);
    const [instructionOpen, setInstructionOpen] = useState(false);
    const [instruction, setInstruction] = useState("");

    useEffect(() => {
      onSaveRequestedRef.current = onSaveRequested;
      onChangeRef.current = onChange;
      onAiEditRequestedRef.current = onAiEditRequested;
    }, [onAiEditRequested, onChange, onSaveRequested]);

    useEffect(() => {
      const parent = containerRef.current;
      if (!parent) {
        return;
      }
      const languageCompartment = languageCompartmentRef.current;
      const readOnlyCompartment = readOnlyCompartmentRef.current;
      const view = new EditorView({
        state: EditorState.create({
          doc: initialContentRef.current,
          extensions: [
            workspaceFileEditorBasicSetup,
            workspaceFileEditorTheme,
            languageCompartment.of([]),
            readOnlyCompartment.of([
              EditorState.readOnly.of(readOnlyRef.current),
              EditorView.editable.of(!readOnlyRef.current),
            ]),
            keymap.of([
              {
                key: "Mod-s",
                preventDefault: true,
                run: () => {
                  onSaveRequestedRef.current?.();
                  return true;
                },
              },
            ]),
            EditorView.updateListener.of((update) => {
              if (update.docChanged && !suppressChangeRef.current) {
                onChangeRef.current?.(true);
              }
              if (!update.selectionSet && !update.docChanged) {
                return;
              }
              if (readOnlyRef.current || !onAiEditRequestedRef.current) {
                return;
              }
              const selection = update.state.selection.main;
              const text = update.state.sliceDoc(selection.from, selection.to);
              if (!text.trim()) {
                setSelectionOverlay(null);
                setInstructionOpen(false);
                return;
              }
              const coords = update.view.coordsAtPos(selection.from);
              const containerRect = parent.getBoundingClientRect();
              if (!coords) {
                setSelectionOverlay(null);
                return;
              }
              setSelectionOverlay({
                selection: {
                  text,
                  startLine: update.state.doc.lineAt(selection.from).number,
                  endLine: update.state.doc.lineAt(selection.to).number,
                },
                top: Math.max(4, coords.top - containerRect.top - 34),
                left: Math.max(4, coords.left - containerRect.left),
              });
            }),
          ],
        }),
        parent,
      });
      viewRef.current = view;
      void loadWorkspaceFileEditorLanguage(resolveWorkspaceFileEditorLanguage(source.path)).then(
        (extension) => {
          if (viewRef.current === view) {
            view.dispatch({ effects: languageCompartment.reconfigure(extension) });
          }
        },
      );
      return () => {
        view.destroy();
        viewRef.current = null;
      };
    }, [source.path]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) {
        return;
      }
      view.dispatch({
        effects: readOnlyCompartmentRef.current.reconfigure([
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
        ]),
      });
      if (readOnly) {
        setSelectionOverlay(null);
        setInstructionOpen(false);
      }
    }, [readOnly]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) {
        return;
      }
      initialContentRef.current = initialContent;
      const current = view.state.doc.toString();
      if (current === initialContent) {
        return;
      }
      suppressChangeRef.current = true;
      view.dispatch({
        changes: { from: 0, to: current.length, insert: initialContent },
      });
      suppressChangeRef.current = false;
    }, [initialContent]);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => viewRef.current?.focus(),
        getContent: () => viewRef.current?.state.doc.toString() ?? "",
        setContent: (content: string) => {
          const view = viewRef.current;
          if (!view) {
            return;
          }
          const current = view.state.doc.toString();
          if (current === content) {
            return;
          }
          suppressChangeRef.current = true;
          view.dispatch({ changes: { from: 0, to: current.length, insert: content } });
          suppressChangeRef.current = false;
        },
        isDirty: () => (viewRef.current?.state.doc.toString() ?? "") !== initialContentRef.current,
        openSearch: () => {
          const view = viewRef.current;
          if (view) {
            openSearchPanel(view);
          }
        },
      }),
      [],
    );

    const submitInstruction = () => {
      const overlay = selectionOverlay;
      const trimmed = instruction.trim();
      if (!overlay || !trimmed) {
        return;
      }
      onAiEditRequestedRef.current?.(overlay.selection, trimmed);
      setInstructionOpen(false);
      setInstruction("");
      setSelectionOverlay(null);
    };

    return (
      <div
        ref={containerRef}
        data-testid={TID_WORKSPACE_FILE_EDITOR}
        className={cn("relative h-full w-full overflow-hidden")}
      >
        {selectionOverlay && !readOnly ? (
          <div
            className="absolute z-20"
            style={{ top: selectionOverlay.top, left: selectionOverlay.left }}
          >
            {instructionOpen ? (
              <div className="w-72 rounded-lg border border-border bg-background p-2 shadow-lg">
                <textarea
                  autoFocus
                  value={instruction}
                  rows={3}
                  placeholder={intl.formatMessage({
                    id: "workspaceFileEditor.ai.instructionPlaceholder",
                  })}
                  className="w-full resize-none rounded-md border border-input-border bg-transparent px-2 py-1 text-ui-sm text-foreground outline-none focus-visible:border-input-border-focused"
                  onChange={(event) => setInstruction(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) {
                      return;
                    }
                    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                      event.preventDefault();
                      submitInstruction();
                    }
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setInstructionOpen(false);
                    }
                  }}
                />
                <div className="mt-1 flex items-center justify-end gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 rounded-md px-2 text-ui-sm"
                    onClick={() => setInstructionOpen(false)}
                  >
                    {intl.formatMessage({ id: "common.cancel" })}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    data-testid={TID_WORKSPACE_FILE_AI_EDIT_SEND}
                    className="h-7 rounded-md px-2 text-ui-sm"
                    disabled={instruction.trim().length === 0}
                    onClick={submitInstruction}
                  >
                    {intl.formatMessage({ id: "workspaceFileEditor.ai.send" })}
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                data-testid={TID_WORKSPACE_FILE_AI_EDIT_TRIGGER}
                className="h-7 gap-1 rounded-md px-2 text-ui-sm shadow-sm"
                onClick={() => setInstructionOpen(true)}
              >
                <Sparkles className="size-3.5" />
                {intl.formatMessage({ id: "workspaceFileEditor.ai.edit" })}
              </Button>
            )}
          </div>
        ) : null}
      </div>
    );
  },
);
