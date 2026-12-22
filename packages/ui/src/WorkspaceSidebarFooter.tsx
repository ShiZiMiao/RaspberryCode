import { memo, type ReactNode } from "react";
import { TID_TASK_SETTINGS_BUTTON } from "@raspberrycode/shared/test-ids";
import { Avatar, AvatarFallback } from "@/components/ui/avatar.js";
import { cn } from "@/components/lib/utils.js";
import { Button } from "@/components/ui/button.js";
import { Settings } from "lucide-react";
import { useRaspberryCodeIntl } from "@/i18n/IntlProvider.js";

export const WorkspaceSidebarFooter = memo(function WorkspaceSidebarFooterComponent({
  onSettingsButtonClick,
  banner,
  className,
}: {
  onSettingsButtonClick?: () => void;
  banner?: ReactNode;
  className?: string;
}) {
  const { intl } = useRaspberryCodeIntl();
  const settingsButtonLabel = intl.formatMessage({ id: "settings.title" });

  return (
    // 页面专属边距由调用方传入，避免修改共享默认样式。
    <footer className={cn("flex shrink-0 flex-col gap-2.5 px-4 pt-2 pb-4", className)}>
      {banner}
      <div className="flex min-w-0 gap-2">
        {/* 沿用原「偏好设置」入口的左侧整行样式：圆形图标 + 加粗文案，超长文案单行截断。 */}
        <Button
          type="button"
          variant="ghost"
          size="lg"
          data-testid={TID_TASK_SETTINGS_BUTTON}
          aria-label={settingsButtonLabel}
          disabled={!onSettingsButtonClick}
          onClick={onSettingsButtonClick}
          className="min-w-0 flex-1 justify-start gap-2 overflow-hidden rounded-tl-2xl rounded-bl-2xl border-0 pl-0"
        >
          <Avatar size="default">
            <AvatarFallback className="bg-background text-foreground">
              <Settings className="size-4" />
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1 overflow-hidden text-left">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 truncate text-ui-base font-semibold text-foreground">
                {settingsButtonLabel}
              </span>
            </div>
          </div>
        </Button>
      </div>
    </footer>
  );
});
