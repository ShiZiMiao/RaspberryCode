import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { IPlatformService, UpdateStatePayload } from "@raspberrycode/shared";
import { UpdateStatusDialogController } from "@/client-update/UpdateStatusDialogController.js";
import { RaspberryCodeIntlProvider } from "@/i18n/IntlProvider.js";
import "@/styles.css";

const params = new URLSearchParams(location.search);
const theme = params.get("theme") === "dark" ? "dark" : "light";
document.documentElement.className = `${theme} theme-zai-${theme} platform-windows-desktop`;

const downloadingState: UpdateStatePayload = {
  kind: "download-progress",
  enabled: true,
  progress: 42,
  version: "0.3.1",
  transferredBytes: 2.5 * 1024 * 1024,
  totalBytes: 71.2 * 1024 * 1024,
};

const availableState: UpdateStatePayload = {
  kind: "update-available",
  enabled: true,
  version: "0.3.1",
};

function Fixture() {
  const [state, setState] = useState<UpdateStatePayload>(downloadingState);
  const [cancelCalls, setCancelCalls] = useState(0);
  const platform = {
    cancelUpdateDownload: async () => {
      setCancelCalls((count) => count + 1);
      // 模拟 main 进程取消后的状态广播：同步回到 update-available。
      setState(availableState);
    },
    getAutoUpdatePreferences: async () => ({
      autoDownloadAndInstallUpdates: false,
      skippedUpdateVersion: null,
    }),
    onSettingsChanged: () => () => {},
    openExternal: () => {},
  } as unknown as IPlatformService;
  return (
    <main className="min-h-dvh bg-background p-5 text-foreground">
      <output data-testid="cancel-calls">{cancelCalls}</output>
      <UpdateStatusDialogController
        platform={platform}
        version={null}
        updateState={state}
        open
        onOpenChange={() => {}}
      />
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <RaspberryCodeIntlProvider initialLocale={params.get("locale") === "en-US" ? "en-US" : "zh-CN"}>
    <Fixture />
  </RaspberryCodeIntlProvider>,
);
