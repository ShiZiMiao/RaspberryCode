import type { WorkspaceSidePaneTab } from "@/lib/workspaceSidePane.js";
import { isEditableShortcutEventTarget } from "@/shortcuts/bindings.js";

export const FILE_FIND_REQUEST_EVENT = "raspberrycode:file-find-request";

interface FileFindRequestDetail {
  tabId: string;
}

/**
 * 最近一次指针按下是否发生在文件区。
 * 文件树行、预览正文和文件 tab 都不是可聚焦元素，单看 activeElement 无法判断
 * 用户是否正在操作文件；用指针落点补足这个上下文。
 */
let lastPointerDownInFilePane = false;

export function trackFileFindPointerDown(event: PointerEvent): void {
  const target = event.target;
  lastPointerDownInFilePane =
    target instanceof Element && target.closest("[data-file-find-scope]") !== null;
}

export function requestFileFind(tabId: string): void {
  if (typeof window === "undefined") {
    return;
  }
  window.dispatchEvent(
    new CustomEvent<FileFindRequestDetail>(FILE_FIND_REQUEST_EVENT, { detail: { tabId } }),
  );
}

export function subscribeFileFindRequest(listener: (tabId: string) => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  const handle = (event: Event) => {
    const detail = (event as CustomEvent<FileFindRequestDetail>).detail;
    if (detail && typeof detail.tabId === "string") {
      listener(detail.tabId);
    }
  };
  window.addEventListener(FILE_FIND_REQUEST_EVENT, handle);
  return () => window.removeEventListener(FILE_FIND_REQUEST_EVENT, handle);
}

/**
 * Cmd/Ctrl+F 是否应路由到文件内查找：
 * - 当前激活的 side pane tab 必须是文件 tab；
 * - 焦点在文件区（文件树/预览/编辑态/文件 tab）内，或最近一次指针按下发生在文件区；
 * - 焦点在文件区外的可编辑元素（聊天输入框等）时仍走任务内查找。
 */
export function isFileFindShortcutTarget(
  target: EventTarget | null,
  activeTab: WorkspaceSidePaneTab | null,
): boolean {
  if (!activeTab || (activeTab.type !== "code-viewer" && activeTab.type !== "file-manager")) {
    return false;
  }
  if (target instanceof Element && target.closest("[data-file-find-scope]")) {
    return true;
  }
  if (isEditableShortcutEventTarget(target)) {
    return false;
  }
  return lastPointerDownInFilePane;
}
