import { createRoot } from "react-dom/client";
import type { IPlatformService, UpdateStatePayload } from "@raspberrycode/shared";
import { UpdateStatusButton } from "@/client-update/UpdateStatusButton.js";
import { RaspberryCodeIntlProvider } from "@/i18n/IntlProvider.js";
import "@/styles.css";

const params = new URLSearchParams(location.search);
const theme = params.get("theme") === "dark" ? "dark" : "light";
document.documentElement.className = `${theme} theme-zai-${theme} platform-windows-desktop`;

const updateState: UpdateStatePayload = {
  kind: "update-available",
  enabled: false,
  version: "9.9.9",
  releaseNotes: {
    version: "9.9.9",
    title: "RaspberryCode v9.9.9",
    markdown: [
      "## 下载地址",
      "",
      "- Windows x86_64：[RaspberryCode-9.9.9-win-x64.exe](https://example.com/RaspberryCode-9.9.9-win-x64.exe)",
      "- Linux ARM64：[RaspberryCode-9.9.9-linux-arm64.AppImage](https://example.com/RaspberryCode-9.9.9-linux-arm64.AppImage)",
      "",
      "## 更新内容",
      "",
      "- 应用内更新日志隐藏下载地址章节",
    ].join("\n"),
    releaseDate: "2026-12-30T00:00:00.000Z",
  },
};

function Fixture() {
  const platform = {
    openExternal: () => {},
  } as unknown as IPlatformService;
  return (
    <main className="min-h-dvh bg-background p-5 text-foreground">
      <UpdateStatusButton platform={platform} version={null} updateState={updateState} />
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <RaspberryCodeIntlProvider
    initialLocale={params.get("locale") === "en-US" ? "en-US" : "zh-CN"}
  >
    <Fixture />
  </RaspberryCodeIntlProvider>,
);
