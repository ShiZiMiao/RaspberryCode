import { useCallback, useEffect, useRef } from "react";
import type { FileWriteCapabilities } from "@raspberrycode/shared";
import { logger } from "@/logger.js";
import { getContainingDirectoryPath } from "@/lib/path.js";
import type {
  WorkspaceFileEditorFilePort,
  WorkspaceFileEditorSaveResult,
  WorkspaceFileEditorSource,
  WorkspaceFileEditorWatcherPort,
} from "./contract.js";
import { useWorkspaceFileEditorStore } from "./editorStore.js";

const writeCapabilitiesCache = new Map<string, Promise<FileWriteCapabilities | null>>();

function getWorkspaceKey(source: WorkspaceFileEditorSource): string {
  return source.workspaceIdentity?.trim() || source.workspacePath;
}

function resolveWriteCapabilities(
  fileService: WorkspaceFileEditorFilePort,
  source: WorkspaceFileEditorSource,
): Promise<FileWriteCapabilities | null> {
  const key = getWorkspaceKey(source);
  const cached = writeCapabilitiesCache.get(key);
  if (cached) {
    return cached;
  }
  const pending = fileService.getWriteCapabilities().catch(() => null);
  writeCapabilitiesCache.set(key, pending);
  return pending;
}

function getErrorCode(error: unknown): string {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return "";
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : "";
}

export function useWorkspaceFileEditor({
  tabId,
  source,
  fileService,
  fileWatcherService,
  enabled,
}: {
  tabId: string;
  source: WorkspaceFileEditorSource;
  fileService: WorkspaceFileEditorFilePort;
  fileWatcherService: WorkspaceFileEditorWatcherPort;
  enabled: boolean;
}) {
  const state = useWorkspaceFileEditorStore((store) => store.byTabId[tabId]);
  const open = useWorkspaceFileEditorStore((store) => store.open);
  const setContent = useWorkspaceFileEditorStore((store) => store.setContent);
  const markSaved = useWorkspaceFileEditorStore((store) => store.markSaved);
  const setReadOnly = useWorkspaceFileEditorStore((store) => store.setReadOnly);
  const setLoading = useWorkspaceFileEditorStore((store) => store.setLoading);
  const setError = useWorkspaceFileEditorStore((store) => store.setError);
  const setExternalChange = useWorkspaceFileEditorStore((store) => store.setExternalChange);
  const setConflict = useWorkspaceFileEditorStore((store) => store.setConflict);
  const discard = useWorkspaceFileEditorStore((store) => store.discard);
  const registerController = useWorkspaceFileEditorStore((store) => store.registerController);
  const unregisterController = useWorkspaceFileEditorStore((store) => store.unregisterController);

  const sourceKey = `${getWorkspaceKey(source)}\0${source.path}`;
  const sourceRef = useRef(source);
  sourceRef.current = source;

  const load = useCallback(async () => {
    setLoading(tabId, true);
    setError(tabId, null);
    try {
      const capabilities = await resolveWriteCapabilities(fileService, source);
      if (!capabilities || !capabilities.writeTextFile) {
        open(tabId, {
          sourceKey,
          content: "",
          savedContent: "",
          revision: { sizeBytes: 0 },
          readOnly: true,
          readOnlyReason: capabilities ? "mobile" : "remote-unsupported",
          loading: false,
          error: null,
          externalChange: false,
          conflict: false,
        });
        return;
      }

      const result = await fileService.readTextFileFull({ path: source.path });
      if (result.isBinary) {
        open(tabId, {
          sourceKey,
          content: "",
          savedContent: "",
          revision: result.revision,
          readOnly: true,
          readOnlyReason: "binary",
          loading: false,
          error: null,
          externalChange: false,
          conflict: false,
        });
        return;
      }

      open(tabId, {
        sourceKey,
        content: result.content,
        savedContent: result.content,
        revision: result.revision,
        readOnly: false,
        loading: false,
        error: null,
        externalChange: false,
        conflict: false,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const tooLarge = /too large to edit/i.test(message);
      open(tabId, {
        sourceKey,
        content: "",
        savedContent: "",
        revision: { sizeBytes: 0 },
        readOnly: true,
        readOnlyReason: tooLarge ? "too-large" : "encoding",
        loading: false,
        error: tooLarge ? null : message,
        externalChange: false,
        conflict: false,
      });
    }
  }, [fileService, open, setError, setLoading, source, sourceKey, tabId]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const current = useWorkspaceFileEditorStore.getState().byTabId[tabId];
    if (current?.sourceKey === sourceKey) {
      return;
    }
    void load();
  }, [enabled, load, sourceKey, tabId]);

  const save = useCallback(async (): Promise<WorkspaceFileEditorSaveResult> => {
    const current = useWorkspaceFileEditorStore.getState().byTabId[tabId];
    if (!current || current.readOnly) {
      return { written: false };
    }
    try {
      const result = await fileService.writeTextFile({
        workspacePath: sourceRef.current.workspacePath,
        path: sourceRef.current.path,
        content: current.content,
        expectedRevision: current.revision ?? undefined,
      });
      if (result.conflict) {
        setConflict(tabId, true);
        return result;
      }
      markSaved(tabId, result.revision);
      return result;
    } catch (error) {
      const code = getErrorCode(error);
      if (code === "EACCES" || code === "EPERM" || code === "EBUSY") {
        setReadOnly(tabId, true, "occupied");
      }
      setError(tabId, error instanceof Error ? error.message : String(error));
      return { written: false };
    }
  }, [fileService, markSaved, setConflict, setError, setReadOnly, tabId]);

  const reload = useCallback(async () => {
    await load();
  }, [load]);

  const discardDraft = useCallback(() => {
    discard(tabId);
  }, [discard, tabId]);

  useEffect(() => {
    registerController(tabId, { save, reload, discard: discardDraft });
    return () => unregisterController(tabId);
  }, [discardDraft, registerController, reload, save, tabId, unregisterController]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const directoryPath = getContainingDirectoryPath(source.path);
    if (!directoryPath) {
      return;
    }
    let cancelled = false;
    let watcherId: string | null = null;
    let subscription: { dispose(): void } | null = null;
    void fileWatcherService
      .watch({ path: directoryPath })
      .then(({ id }) => {
        if (cancelled) {
          void fileWatcherService.unwatch({ id });
          return;
        }
        watcherId = id;
        subscription = fileWatcherService.onDynamicChange(id)((event) => {
          if (event.changedPath && event.changedPath !== source.path) {
            return;
          }
          const current = useWorkspaceFileEditorStore.getState().byTabId[tabId];
          if (!current) {
            return;
          }
          if (current.dirty) {
            setExternalChange(tabId, true);
          } else {
            void load();
          }
        });
      })
      .catch((error: unknown) => {
        logger.warn("[WorkspaceFileEditor] 监听文件失败", {
          path: source.path,
          error: error instanceof Error ? error.message : String(error),
        });
      });

    return () => {
      cancelled = true;
      subscription?.dispose();
      if (watcherId) {
        void fileWatcherService.unwatch({ id: watcherId }).catch(() => undefined);
      }
    };
  }, [enabled, fileWatcherService, load, setExternalChange, source.path, tabId]);

  return {
    state,
    save,
    reload,
    discard: discardDraft,
    setContent: (content: string) => setContent(tabId, content),
    clearExternalChange: () => setExternalChange(tabId, false),
    clearConflict: () => setConflict(tabId, false),
  };
}
