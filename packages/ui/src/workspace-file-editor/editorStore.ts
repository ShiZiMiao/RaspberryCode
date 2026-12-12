import { create } from "zustand";
import type { FileRevision } from "@raspberrycode/shared";
import type {
  WorkspaceFileEditorReadOnlyReason,
  WorkspaceFileEditorSaveResult,
} from "./contract.js";

export interface WorkspaceFileEditorTabState {
  sourceKey: string;
  content: string;
  savedContent: string;
  revision: FileRevision | null;
  dirty: boolean;
  readOnly: boolean;
  readOnlyReason?: WorkspaceFileEditorReadOnlyReason;
  loading: boolean;
  error: string | null;
  externalChange: boolean;
  conflict: boolean;
}

export interface WorkspaceFileEditorController {
  save(): Promise<WorkspaceFileEditorSaveResult>;
  reload(): Promise<void>;
  discard(): void;
}

interface WorkspaceFileEditorStoreState {
  byTabId: Record<string, WorkspaceFileEditorTabState>;
  controllers: Record<string, WorkspaceFileEditorController>;
  get: (tabId: string) => WorkspaceFileEditorTabState | undefined;
  open: (tabId: string, state: Omit<WorkspaceFileEditorTabState, "dirty">) => void;
  setContent: (tabId: string, content: string) => void;
  markSaved: (tabId: string, revision: FileRevision) => void;
  setReadOnly: (
    tabId: string,
    readOnly: boolean,
    reason?: WorkspaceFileEditorReadOnlyReason,
  ) => void;
  setLoading: (tabId: string, loading: boolean) => void;
  setError: (tabId: string, error: string | null) => void;
  setExternalChange: (tabId: string, externalChange: boolean) => void;
  setConflict: (tabId: string, conflict: boolean) => void;
  discard: (tabId: string) => void;
  remove: (tabId: string) => void;
  registerController: (tabId: string, controller: WorkspaceFileEditorController) => void;
  unregisterController: (tabId: string) => void;
}

function updateTab(
  state: WorkspaceFileEditorStoreState,
  tabId: string,
  update: (current: WorkspaceFileEditorTabState) => WorkspaceFileEditorTabState,
): Partial<WorkspaceFileEditorStoreState> {
  const current = state.byTabId[tabId];
  if (!current) {
    return {};
  }
  return { byTabId: { ...state.byTabId, [tabId]: update(current) } };
}

export const useWorkspaceFileEditorStore = create<WorkspaceFileEditorStoreState>((set, get) => ({
  byTabId: {},
  controllers: {},
  get: (tabId) => get().byTabId[tabId],
  open: (tabId, next) =>
    set((state) => ({
      byTabId: {
        ...state.byTabId,
        [tabId]: {
          ...next,
          dirty: next.content !== next.savedContent,
        },
      },
    })),
  setContent: (tabId, content) =>
    set((state) =>
      updateTab(state, tabId, (current) => ({
        ...current,
        content,
        dirty: content !== current.savedContent,
      })),
    ),
  markSaved: (tabId, revision) =>
    set((state) =>
      updateTab(state, tabId, (current) => ({
        ...current,
        savedContent: current.content,
        revision,
        dirty: false,
        conflict: false,
        externalChange: false,
      })),
    ),
  setReadOnly: (tabId, readOnly, reason) =>
    set((state) =>
      updateTab(state, tabId, (current) => ({
        ...current,
        readOnly,
        readOnlyReason: reason,
      })),
    ),
  setLoading: (tabId, loading) =>
    set((state) => updateTab(state, tabId, (current) => ({ ...current, loading }))),
  setError: (tabId, error) =>
    set((state) => updateTab(state, tabId, (current) => ({ ...current, error }))),
  setExternalChange: (tabId, externalChange) =>
    set((state) => updateTab(state, tabId, (current) => ({ ...current, externalChange }))),
  setConflict: (tabId, conflict) =>
    set((state) => updateTab(state, tabId, (current) => ({ ...current, conflict }))),
  discard: (tabId) =>
    set((state) =>
      updateTab(state, tabId, (current) => ({
        ...current,
        content: current.savedContent,
        dirty: false,
        conflict: false,
        externalChange: false,
      })),
    ),
  remove: (tabId) =>
    set((state) => {
      const { [tabId]: _removed, ...byTabId } = state.byTabId;
      const { [tabId]: _controller, ...controllers } = state.controllers;
      return { byTabId, controllers };
    }),
  registerController: (tabId, controller) =>
    set((state) => ({ controllers: { ...state.controllers, [tabId]: controller } })),
  unregisterController: (tabId) =>
    set((state) => {
      const { [tabId]: _removed, ...controllers } = state.controllers;
      return { controllers };
    }),
}));
