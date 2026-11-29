import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { IRaspberryCodeSessionService, RaspberryCodeShareItem } from "@raspberrycode/services";
import { Button } from "@/components/ui/button.js";
import { Badge } from "@/components/ui/badge.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import { toast } from "@/components/ui/toast.js";
import { useConfirmDialog } from "@/hooks/useConfirmDialog.js";
import { usePlatform } from "@/hooks/usePlatform.js";
import { useRaspberryCodeIntl } from "@/i18n/IntlProvider.js";
import { logger } from "@/logger.js";
import { TID_SHARE_MANAGEMENT_DIALOG } from "@raspberrycode/shared/test-ids";

type ShareService = Pick<
  IRaspberryCodeSessionService,
  "listShares" | "setShareStatus" | "deleteShare"
>;

const ACCESS_MODE_LABEL_IDS: Record<string, string> = {
  private: "shareManagement.accessPrivate",
  public_readonly: "shareManagement.accessPublicReadonly",
  public_importable: "shareManagement.accessPublicImportable",
};

function isExpired(item: RaspberryCodeShareItem): boolean {
  return item.status === "active" && item.expiresAt <= Date.now();
}

export function ShareManagementDialog({
  open,
  onOpenChange,
  service,
  onCopyText,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  service: ShareService;
  onCopyText: (label: string, value: string | null) => Promise<void>;
}) {
  const { intl, locale } = useRaspberryCodeIntl();
  const platform = usePlatform();
  const confirmDialog = useConfirmDialog();
  const [items, setItems] = useState<RaspberryCodeShareItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyShareId, setBusyShareId] = useState<string | null>(null);
  const requestSeqRef = useRef(0);
  const wasOpenRef = useRef(false);

  const formatTime = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
    });
    return (value: number) => formatter.format(new Date(value));
  }, [locale]);

  const loadFirstPage = useCallback(async () => {
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setLoading(true);
    setError(null);
    try {
      const result = await service.listShares();
      if (requestSeqRef.current !== seq) return;
      setItems(result.items);
      setNextCursor(result.nextCursor);
    } catch (loadError) {
      if (requestSeqRef.current !== seq) return;
      logger.warn("[ShareManagementDialog] 加载分享列表失败", {
        error: loadError instanceof Error ? loadError.message : String(loadError),
      });
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      if (requestSeqRef.current === seq) setLoading(false);
    }
  }, [service]);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      setItems([]);
      setNextCursor(undefined);
      void loadFirstPage();
      return;
    }
    if (!open) {
      wasOpenRef.current = false;
      // 关闭时让在途请求的结果失效，避免下次打开先闪一帧旧列表。
      requestSeqRef.current += 1;
    }
  }, [open, loadFirstPage]);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const result = await service.listShares({ cursor: nextCursor });
      setItems((previous) => [...previous, ...result.items]);
      setNextCursor(result.nextCursor);
    } catch (loadError) {
      toast(
        `${intl.formatMessage({ id: "shareManagement.loadFailed" })}: ${
          loadError instanceof Error ? loadError.message : String(loadError)
        }`,
      );
    } finally {
      setLoadingMore(false);
    }
  };

  const replaceItem = (next: RaspberryCodeShareItem) => {
    setItems((previous) => previous.map((item) => (item.shareId === next.shareId ? next : item)));
  };

  const handleCopy = async (item: RaspberryCodeShareItem) => {
    await onCopyText(item.title, item.shareUrl);
    toast(intl.formatMessage({ id: "shareManagement.copied" }));
  };

  const handleOpen = (item: RaspberryCodeShareItem) => {
    void platform.openExternal(item.shareUrl);
  };

  const handleToggleStatus = async (item: RaspberryCodeShareItem) => {
    const nextStatus = item.status === "revoked" ? "active" : "revoked";
    if (nextStatus === "revoked") {
      const confirmed = await confirmDialog({
        title: intl.formatMessage({ id: "shareManagement.revokeConfirmTitle" }),
        description: intl.formatMessage({ id: "shareManagement.revokeConfirmDescription" }),
        confirmLabel: intl.formatMessage({ id: "shareManagement.revoke" }),
        confirmVariant: "destructive",
      });
      if (!confirmed) return;
    }
    setBusyShareId(item.shareId);
    try {
      const updated = await service.setShareStatus({ shareId: item.shareId, status: nextStatus });
      replaceItem(updated);
      toast(
        intl.formatMessage({
          id: nextStatus === "revoked" ? "shareManagement.revoked" : "shareManagement.restored",
        }),
      );
    } catch (actionError) {
      toast(
        `${intl.formatMessage({ id: "shareManagement.actionFailed" })}: ${
          actionError instanceof Error ? actionError.message : String(actionError)
        }`,
      );
    } finally {
      setBusyShareId(null);
    }
  };

  const handleDelete = async (item: RaspberryCodeShareItem) => {
    const confirmed = await confirmDialog({
      title: intl.formatMessage({ id: "shareManagement.deleteConfirmTitle" }),
      description: intl.formatMessage({ id: "shareManagement.deleteConfirmDescription" }),
      confirmLabel: intl.formatMessage({ id: "common.delete" }),
      confirmVariant: "destructive",
    });
    if (!confirmed) return;
    setBusyShareId(item.shareId);
    try {
      await service.deleteShare({ shareId: item.shareId });
      setItems((previous) => previous.filter((entry) => entry.shareId !== item.shareId));
      toast(intl.formatMessage({ id: "shareManagement.deleted" }));
    } catch (actionError) {
      toast(
        `${intl.formatMessage({ id: "shareManagement.actionFailed" })}: ${
          actionError instanceof Error ? actionError.message : String(actionError)
        }`,
      );
    } finally {
      setBusyShareId(null);
    }
  };

  const renderItem = (item: RaspberryCodeShareItem) => {
    const expired = isExpired(item);
    const busy = busyShareId === item.shareId;
    const statusBadge =
      item.status === "revoked"
        ? {
            label: intl.formatMessage({ id: "shareManagement.statusRevoked" }),
            variant: "destructive" as const,
          }
        : expired
          ? {
              label: intl.formatMessage({ id: "shareManagement.statusExpired" }),
              variant: "outline" as const,
            }
          : {
              label: intl.formatMessage({ id: "shareManagement.statusActive" }),
              variant: "secondary" as const,
            };
    const accessLabel = intl.formatMessage({
      id: ACCESS_MODE_LABEL_IDS[item.accessMode] ?? "shareManagement.accessPublicReadonly",
    });
    return (
      <li
        key={item.shareId}
        className="flex min-w-0 flex-col gap-2 rounded-xl border border-border p-3"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-ui-base font-medium">{item.title}</span>
          <Badge variant={statusBadge.variant}>{statusBadge.label}</Badge>
        </div>
        <div className="truncate text-ui-xs text-muted-foreground" title={item.shareUrl}>
          {item.shareUrl}
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-ui-xs text-muted-foreground">
          <span>{accessLabel}</span>
          <span>
            {intl.formatMessage(
              { id: "shareManagement.createdAt" },
              { time: formatTime(item.createdAt) },
            )}
          </span>
          <span>
            {intl.formatMessage(
              { id: "shareManagement.expiresAt" },
              { time: formatTime(item.expiresAt) },
            )}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={() => void handleCopy(item)}>
            {intl.formatMessage({ id: "shareManagement.copyLink" })}
          </Button>
          {!expired && item.status === "active" ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => handleOpen(item)}>
              {intl.formatMessage({ id: "common.open" })}
            </Button>
          ) : null}
          {!expired ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => void handleToggleStatus(item)}
            >
              {intl.formatMessage({
                id:
                  item.status === "revoked" ? "shareManagement.restore" : "shareManagement.revoke",
              })}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-destructive hover:text-destructive"
            disabled={busy}
            onClick={() => void handleDelete(item)}
          >
            {intl.formatMessage({ id: "common.delete" })}
          </Button>
        </div>
      </li>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid={TID_SHARE_MANAGEMENT_DIALOG}
        className="max-w-2xl overflow-hidden rounded-2xl p-0"
      >
        <div className="flex min-w-0 flex-col">
          <DialogHeader className="space-y-1 px-6 pt-6">
            <DialogTitle>{intl.formatMessage({ id: "shareManagement.title" })}</DialogTitle>
            <DialogDescription>
              {intl.formatMessage({ id: "shareManagement.description" })}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] min-h-32 overflow-y-auto px-6 py-4">
            {loading ? (
              <div className="py-10 text-center text-ui-sm text-muted-foreground">
                {intl.formatMessage({ id: "common.loading" })}
              </div>
            ) : error ? (
              <div className="flex flex-col items-center gap-3 py-10 text-center">
                <div className="text-ui-sm text-muted-foreground">
                  {intl.formatMessage({ id: "shareManagement.loadFailed" })}
                </div>
                <div className="max-w-full break-all text-ui-xs text-muted-foreground">{error}</div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void loadFirstPage()}
                >
                  {intl.formatMessage({ id: "common.retry" })}
                </Button>
              </div>
            ) : items.length === 0 ? (
              <div className="py-10 text-center text-ui-sm text-muted-foreground">
                {intl.formatMessage({ id: "shareManagement.empty" })}
              </div>
            ) : (
              <ul className="flex flex-col gap-2">{items.map(renderItem)}</ul>
            )}
            {nextCursor && !loading && !error ? (
              <div className="mt-3 flex justify-center">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={loadingMore}
                  onClick={() => void handleLoadMore()}
                >
                  {intl.formatMessage({ id: "shareManagement.loadMore" })}
                </Button>
              </div>
            ) : null}
          </div>
          <DialogFooter className="border-t border-border px-6 py-3">
            <Button type="button" variant="secondary" size="lg" onClick={() => onOpenChange(false)}>
              {intl.formatMessage({ id: "common.close" })}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
