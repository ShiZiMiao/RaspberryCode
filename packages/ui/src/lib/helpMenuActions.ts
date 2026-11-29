import type { IPlatformService } from "@raspberrycode/shared";
import type { IntlInstance } from "@/i18n/IntlProvider.js";
import { runExportLogsAction } from "@/lib/exportLogsAction.js";

export interface HelpMenuActionHandlers {
  exportLogs: () => void;
}

export function createHelpMenuActionHandlers({
  platform,
  intl,
}: {
  platform: Pick<IPlatformService, "exportLogs">;
  intl: IntlInstance;
}): HelpMenuActionHandlers {
  return {
    exportLogs: () => {
      void runExportLogsAction(platform, intl);
    },
  };
}
