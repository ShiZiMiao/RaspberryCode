import { createRoot } from "react-dom/client";
import { MessageResponse } from "@/components/ai-elements/message.js";
import { TooltipProvider } from "@/components/ui/tooltip.js";
import { RaspberryCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { DEFAULT_CODE_PREVIEW_SETTINGS } from "@/lib/codePreviewSettings.js";
import "@/styles.css";

const query = new URLSearchParams(location.search);
const locale = query.get("locale") === "en-US" ? "en-US" : "zh-CN";
const theme = query.get("theme") === "light" ? "light" : "dark";
document.documentElement.className = `${theme} theme-${theme}`;

const csv = [
  "姓名,年龄,城市,职业",
  "张三,28,北京,工程师",
  '李四,34,"上海, 浦东",设计师',
  "王五,25,广州,教师",
].join("\n");

const markdown = ["```csv", csv, "```", "", "```ts", "const answer = 42;", "```"].join("\n");

function Fixture() {
  return (
    <main className="min-h-screen bg-background p-4 text-foreground">
      <div className="mx-auto w-full max-w-3xl" data-testid="message-host">
        <MessageResponse codePreviewSettings={DEFAULT_CODE_PREVIEW_SETTINGS} theme={theme}>
          {markdown}
        </MessageResponse>
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <RaspberryCodeIntlProvider initialLocale={locale}>
    <TooltipProvider>
      <Fixture />
    </TooltipProvider>
  </RaspberryCodeIntlProvider>,
);
