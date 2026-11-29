import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  IRaspberryCodeSessionService,
  RaspberryCodeRemoteControlLink,
} from "@raspberrycode/services";
import { Button } from "@/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.js";
import { toast } from "@/components/ui/toast.js";
import { usePlatform } from "@/hooks/usePlatform.js";
import { useRaspberryCodeIntl } from "@/i18n/IntlProvider.js";
import { logger } from "@/logger.js";
import { TID_REMOTE_CONTROL_DIALOG, TID_REMOTE_CONTROL_TTL_SELECT } from "@raspberrycode/shared/test-ids";

type RemoteControlService = Pick<IRaspberryCodeSessionService, "createRemoteControlLink">;

// 与 Worker 的 REMOTE_TOKEN_MIN/MAX_TTL_MS 对齐：默认 1 小时，上限 7 天。
const TTL_OPTIONS = [
  { value: "1h", ttlMs: 60 * 60 * 1000, labelId: "remoteControl.ttl1h" },
  { value: "1d", ttlMs: 24 * 60 * 60 * 1000, labelId: "remoteControl.ttl1d" },
  { value: "7d", ttlMs: 7 * 24 * 60 * 60 * 1000, labelId: "remoteControl.ttl7d" },
] as const;
type TtlValue = (typeof TTL_OPTIONS)[number]["value"];

export function RemoteControlDialog({
  open,
  onOpenChange,
  service,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  service: RemoteControlService;
}) {
  const { intl, locale } = useRaspberryCodeIntl();
  const platform = usePlatform();
  const [link, setLink] = useState<RaspberryCodeRemoteControlLink | null>(null);
  const [ttl, setTtl] = useState<TtlValue>("1h");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);
  const wasOpenRef = useRef(false);

  const formatTime = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
    });
    return (value: number) => formatter.format(new Date(value));
  }, [locale]);

  const loadLink = useCallback(
    async (ttlValue: TtlValue = ttl) => {
      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;
      setLoading(true);
      setError(null);
      try {
        const option = TTL_OPTIONS.find((item) => item.value === ttlValue) ?? TTL_OPTIONS[0];
        const result = await service.createRemoteControlLink({ ttlMs: option.ttlMs });
        if (requestSeqRef.current !== seq) return;
        setLink(result);
      } catch (loadError) {
        if (requestSeqRef.current !== seq) return;
        logger.warn("[RemoteControlDialog] 生成远控链接失败", {
          error: loadError instanceof Error ? loadError.message : String(loadError),
        });
        setError(loadError instanceof Error ? loadError.message : String(loadError));
      } finally {
        if (requestSeqRef.current === seq) setLoading(false);
      }
    },
    [service, ttl],
  );

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      setLink(null);
      void loadLink();
      return;
    }
    if (!open) {
      wasOpenRef.current = false;
      requestSeqRef.current += 1;
    }
  }, [open, loadLink]);

  const handleCopy = async () => {
    if (!link) return;
    try {
      // 链接里的终端 token 是控制凭据，不能走会记录原文的通用复制 helper。
      await navigator.clipboard.writeText(link.url);
      toast(intl.formatMessage({ id: "remoteControl.copied" }));
    } catch (copyError) {
      logger.warn("[RemoteControlDialog] 复制远控链接失败", {
        error: copyError instanceof Error ? copyError.message : String(copyError),
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid={TID_REMOTE_CONTROL_DIALOG}
        className="max-w-xl overflow-hidden rounded-2xl p-0"
      >
        <div className="flex min-w-0 flex-col">
          <DialogHeader className="space-y-1 px-6 pt-6">
            <DialogTitle>{intl.formatMessage({ id: "remoteControl.title" })}</DialogTitle>
            <DialogDescription>
              {intl.formatMessage({ id: "remoteControl.description" })}
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-w-0 flex-col gap-3 px-6 py-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-ui-sm text-muted-foreground">
                {intl.formatMessage({ id: "remoteControl.ttlLabel" })}
              </span>
              <Select
                value={ttl}
                disabled={loading}
                onValueChange={(value) => {
                  const next = value as TtlValue;
                  setTtl(next);
                  void loadLink(next);
                }}
              >
                <SelectTrigger className="w-32" data-testid={TID_REMOTE_CONTROL_TTL_SELECT}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TTL_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {intl.formatMessage({ id: option.labelId })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {loading ? (
              <div className="py-8 text-center text-ui-sm text-muted-foreground">
                {intl.formatMessage({ id: "remoteControl.loading" })}
              </div>
            ) : error ? (
              <div className="flex flex-col items-center gap-3 py-8 text-center">
                <div className="text-ui-sm text-muted-foreground">
                  {intl.formatMessage({ id: "remoteControl.loadFailed" })}
                </div>
                <div className="max-w-full break-all text-ui-xs text-muted-foreground">{error}</div>
                <Button type="button" variant="outline" size="sm" onClick={() => void loadLink()}>
                  {intl.formatMessage({ id: "common.retry" })}
                </Button>
              </div>
            ) : link ? (
              <>
                <textarea
                  readOnly
                  value={link.url}
                  rows={3}
                  className="w-full resize-none rounded-lg border border-border bg-surface p-2 font-mono text-ui-xs text-foreground"
                  onFocus={(event) => event.currentTarget.select()}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" onClick={() => void handleCopy()}>
                    {intl.formatMessage({ id: "remoteControl.copyLink" })}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void platform.openExternal(link.url)}
                  >
                    {intl.formatMessage({ id: "common.open" })}
                  </Button>
                  <span className="text-ui-xs text-muted-foreground">
                    {intl.formatMessage(
                      { id: "remoteControl.expiresAt" },
                      { time: formatTime(link.expiresAt) },
                    )}
                  </span>
                </div>
                <div className="rounded-lg border border-warning/40 bg-warning/10 p-2 text-ui-xs text-warning">
                  {intl.formatMessage({ id: "remoteControl.warning" })}
                </div>
              </>
            ) : null}
          </div>
          <DialogFooter className="border-t border-border px-6 py-3">
            <Button
              type="button"
              variant="ghost"
              size="lg"
              disabled={loading}
              onClick={() => void loadLink()}
            >
              {intl.formatMessage({ id: "remoteControl.refresh" })}
            </Button>
            <Button type="button" variant="secondary" size="lg" onClick={() => onOpenChange(false)}>
              {intl.formatMessage({ id: "common.close" })}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
