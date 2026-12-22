import { createRoot } from "react-dom/client";
import { useState } from "react";
import { RaspberryCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { PlatformProvider } from "@/hooks/usePlatform.js";
import { TooltipProvider } from "@/components/ui/tooltip.js";
import { AppearanceSectionContent } from "@/settingsCodePreview.js";
import { WorkspaceSidebarFooter } from "@/WorkspaceSidebarFooter.js";
import { createRaspberryCodeStore } from "@/store/index.js";
import "@/styles.css";

const query = new URLSearchParams(location.search);
const locale = (query.get("locale") ?? "zh-CN") as "zh-CN" | "en-US";
const theme = (query.get("theme") ?? "light") as "light" | "dark";
const isDesktop = query.get("desktop") !== "0";

const store = createRaspberryCodeStore({
  send: async () => {},
  onMessage: () => () => {},
} as never);
store.getState().setTheme(theme);

let zoomLevel = 0;
const zoomListeners = new Set<(state: { zoomLevel: number }) => void>();
const commands: string[] = [];
(window as unknown as { __zoomCommands: string[] }).__zoomCommands = commands;
(window as unknown as { __settingsClicked: boolean }).__settingsClicked = false;

const platform = {
  getDesktopZoomLevel: async () => ({ zoomLevel }),
  onDesktopZoomLevelChanged: (callback: (state: { zoomLevel: number }) => void) => {
    zoomListeners.add(callback);
    callback({ zoomLevel });
    return () => zoomListeners.delete(callback);
  },
  executeDesktopCommand: async (command: string) => {
    commands.push(command);
    if (command === "zoomIn") zoomLevel = Math.min(5, zoomLevel + 1);
    else if (command === "zoomOut") zoomLevel = Math.max(-3, zoomLevel - 1);
    else if (command === "resetZoom") zoomLevel = 0;
    for (const listener of zoomListeners) listener({ zoomLevel });
  },
} as never;

function Fixture() {
  const [state] = useState(store.getState());
  return (
    <RaspberryCodeIntlProvider initialLocale={locale}>
      <PlatformProvider platform={platform}>
        <TooltipProvider>
          <main className="bg-background text-foreground p-4" style={{ minHeight: "100vh" }}>
            <AppearanceSectionContent
              codePreviewSettings={state.codePreviewSettings}
              setCodePreviewSettings={state.setCodePreviewSettings}
              theme={state.theme}
              setTheme={state.setTheme}
              isDesktop={isDesktop}
              uiFontSizePx={state.uiFontSizePx}
              setUiFontSizePx={state.setUiFontSizePx}
            />
            <div style={{ width: 240 }}>
              <WorkspaceSidebarFooter
                onSettingsButtonClick={() => {
                  (window as unknown as { __settingsClicked: boolean }).__settingsClicked = true;
                }}
              />
            </div>
          </main>
        </TooltipProvider>
      </PlatformProvider>
    </RaspberryCodeIntlProvider>
  );
}

createRoot(document.getElementById("root")!).render(<Fixture />);
