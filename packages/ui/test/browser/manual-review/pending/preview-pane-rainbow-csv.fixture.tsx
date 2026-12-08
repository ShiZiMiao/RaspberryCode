import { createRoot } from "react-dom/client";
import { CodeContent } from "@/previewPaneCodeContent.js";
import { TooltipProvider } from "@/components/ui/tooltip.js";
import { RaspberryCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { DEFAULT_CODE_PREVIEW_SETTINGS } from "@/lib/codePreviewSettings.js";
import { inferCodeLanguage } from "@/lib/codeViewer.js";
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

// 走真实路径：.csv 扩展名必须被 inferCodeLanguage 识别为 Shiki 的 csv 语法。
const csvLanguage = inferCodeLanguage("/project/示例数据.csv", csv);

function Fixture() {
  return (
    <main className="h-screen bg-background p-4 text-foreground">
      <div
        className="h-full w-full overflow-hidden rounded-xl border border-border bg-card"
        data-testid="preview-host"
      >
        <CodeContent
          code={csv}
          codePreviewSettings={DEFAULT_CODE_PREVIEW_SETTINGS}
          codeTheme={theme === "light" ? "github-light" : "github-dark"}
          language={csvLanguage}
          rainbowCsv
          theme={theme}
          wrapLongLines={false}
        />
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
