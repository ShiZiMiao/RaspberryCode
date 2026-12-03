import { rebuildGlobalMemoryIndex } from "../../memory/global/global-write.js";
import type { AgentRuntimeInternal } from "../internal.js";

const GLOBAL_MEMORY_INDEX_REBUILD_DEBOUNCE_MS = 2_000;

export function scheduleGlobalMemoryIndexRebuild(runtime: AgentRuntimeInternal): void {
  if (runtime.shuttingDown) return;
  if (!runtime.globalMemoryRoot || !runtime.fileSystemPort) return;
  if (runtime.globalMemoryIndexRebuildTimer) {
    clearTimeout(runtime.globalMemoryIndexRebuildTimer);
  }
  runtime.globalMemoryIndexRebuildTimer = setTimeout(() => {
    runtime.globalMemoryIndexRebuildTimer = undefined;
    void rebuildGlobalMemoryIndex({
      fileSystem: runtime.fileSystemPort!,
      rootDir: runtime.globalMemoryRoot!,
      trace: runtime.rootTraceContext,
    }).catch(() => {
      // 索引重建失败不改变前台 turn；下一次成功 turn 会再次触发。
    });
  }, GLOBAL_MEMORY_INDEX_REBUILD_DEBOUNCE_MS);
  runtime.globalMemoryIndexRebuildTimer.unref?.();
}

export function cancelGlobalMemoryIndexRebuild(runtime: {
  globalMemoryIndexRebuildTimer?: ReturnType<typeof setTimeout>;
}): void {
  if (!runtime.globalMemoryIndexRebuildTimer) return;
  clearTimeout(runtime.globalMemoryIndexRebuildTimer);
  runtime.globalMemoryIndexRebuildTimer = undefined;
}
