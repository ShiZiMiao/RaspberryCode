import {
  resolveGlobalCandidatesRoot,
  resolveGlobalRejectedRoot,
} from "../../memory/global/global-root.js";
import { promoteGlobalMemoryCandidates } from "../../memory/global/global-promotion.js";
import type { AgentRuntimeInternal } from "../internal.js";

const GLOBAL_MEMORY_PROMOTION_THROTTLE_MS = 60 * 60 * 1000;

export function scheduleGlobalMemoryPromotion(runtime: AgentRuntimeInternal): void {
  if (runtime.shuttingDown) return;
  if (!runtime.globalMemoryRoot || !runtime.fileSystemPort) return;
  const cliStorageRoot = runtime.config.memory?.cliStorageRoot;
  if (!cliStorageRoot) return;

  const nowMs = runtime.now().getTime();
  if (nowMs - runtime.globalMemoryLastPromotionAtMs < GLOBAL_MEMORY_PROMOTION_THROTTLE_MS) {
    return;
  }
  runtime.globalMemoryLastPromotionAtMs = nowMs;

  void promoteGlobalMemoryCandidates({
    fileSystem: runtime.fileSystemPort,
    memoryRoot: runtime.globalMemoryRoot,
    candidatesRoot: resolveGlobalCandidatesRoot({ cliStorageRoot }),
    rejectedRoot: resolveGlobalRejectedRoot({ cliStorageRoot }),
    nowMs,
    trace: runtime.rootTraceContext,
  }).catch(() => {
    // 晋升失败不改变前台 turn；下一次成功 turn 会再次触发。
  });
}
