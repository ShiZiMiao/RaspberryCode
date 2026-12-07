/**
 * 独立桌面预览标签页。
 *
 * 数据来自 main 读取的临时 PNG（runtime 在隔离桌面写帧）。
 * 只在隔离桌面模式下自动打开；任务结束后保留最后一帧并标注「已结束」。
 * 预览是只读旁路：读取失败只显示占位，不影响 CUA 主流程。
 */

import { useEffect, useRef, useState } from "react";
import type { HostCuaOperationStateResponse } from "@raspberrycode/shared";
import { useRaspberryCodeIntl } from "@/i18n/IntlProvider.js";
import { usePlatform } from "@/hooks/usePlatform.js";
import { getLatestCuaOperationState } from "@/lib/cuaPreviewState.js";
import { logger } from "@/logger.js";

const FRAME_POLL_INTERVAL_MS = 500;

interface CuaPreviewFrameState {
  dataUrl: string;
  mtimeMs: number;
}

export function CuaPreviewPane({
  workspaceKey,
  isVisible,
}: {
  workspaceKey: string;
  isVisible: boolean;
}) {
  const { intl } = useRaspberryCodeIntl();
  const platform = usePlatform();
  const [frame, setFrame] = useState<CuaPreviewFrameState | null>(null);
  // 标签页由操作状态事件触发打开，挂载时事件已经过去；从模块级缓存恢复当前状态。
  const [active, setActive] = useState(() => {
    const latest = getLatestCuaOperationState(workspaceKey);
    return latest?.active === true && latest.isolatedDesktop === true;
  });
  const lastMtimeRef = useRef(0);

  // 订阅 CUA 操作状态：只认当前 workspace 的隔离桌面操作。
  useEffect(() => {
    const subscribe = platform.onCuaOperationState;
    if (!subscribe) return;
    return subscribe((event: HostCuaOperationStateResponse) => {
      const eventWorkspaceKey = event.workspaceIdentity?.trim() || event.workspacePath;
      if (eventWorkspaceKey !== workspaceKey) return;
      if (!event.isolatedDesktop) return;
      setActive(event.active);
    });
  }, [platform, workspaceKey]);

  // 轮询预览帧；main 按 mtime 去重，未变化时返回 null。标签页不可见时暂停。
  useEffect(() => {
    const read = platform.readCuaPreviewFrame;
    if (!read || !isVisible) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      try {
        const next = await read(lastMtimeRef.current);
        if (!cancelled && next) {
          lastMtimeRef.current = next.mtimeMs;
          setFrame(next);
        }
      } catch (error) {
        logger.debug("[cua-preview] 读取预览帧失败", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
      if (!cancelled) timer = setTimeout(poll, FRAME_POLL_INTERVAL_MS);
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [platform, isVisible]);

  const statusLabel = active
    ? intl.formatMessage({ id: "cuaPreview.status.active" })
    : frame
      ? intl.formatMessage({ id: "cuaPreview.status.ended" })
      : intl.formatMessage({ id: "cuaPreview.status.waiting" });

  return (
    <section
      data-testid="cua-preview-pane"
      data-status={active ? "active" : frame ? "ended" : "waiting"}
      className="flex h-full min-h-0 min-w-0 flex-col bg-panel text-foreground-subtle"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2 text-ui-sm">
        <span
          aria-hidden="true"
          className={
            active
              ? "size-2 shrink-0 rounded-full bg-success ring-2 ring-success/20"
              : "size-2 shrink-0 rounded-full bg-foreground-subtle/40"
          }
        />
        <span className="min-w-0 flex-1 truncate font-medium text-foreground">
          {intl.formatMessage({ id: "cuaPreview.title" })}
        </span>
        <span role="status" className="shrink-0 text-ui-xs">
          {statusLabel}
        </span>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-background">
        {frame ? (
          <img
            src={frame.dataUrl}
            alt={intl.formatMessage({ id: "cuaPreview.imageAlt" })}
            className="max-h-full max-w-full object-contain"
            draggable={false}
          />
        ) : (
          <span className="text-ui-sm text-foreground-subtle">
            {intl.formatMessage({ id: "cuaPreview.empty" })}
          </span>
        )}
      </div>
    </section>
  );
}
