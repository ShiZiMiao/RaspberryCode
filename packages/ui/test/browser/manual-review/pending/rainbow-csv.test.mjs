import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright-core";

// 真实 MessageResponse + CodeBlock：验证对话区 CSV 使用 Shiki csv 语法按列着色，且没有开关。
test("conversation rainbow csv columns without toggle", { timeout: 240000 }, async () => {
  const root = fileURLToPath(new URL("../../../../../../", import.meta.url));
  const entry = "/packages/ui/test/browser/manual-review/pending/rainbow-csv.fixture.tsx";
  const artifacts = join(root, "packages/desktop/.e2e-artifacts/rainbow-csv");
  await mkdir(artifacts, { recursive: true });
  const server = await createServer({
    root,
    configFile: false,
    plugins: [
      {
        name: "rainbow-csv",
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (!req.url?.startsWith("/fixture?")) return next();
            res.setHeader("Content-Type", "text/html");
            res.end(
              await vite.transformIndexHtml(
                req.url,
                `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1" /></head><body><div id="root"></div><script type="module" src="${entry}"></script></body></html>`,
              ),
            );
          });
        },
      },
      react(),
      tailwindcss(),
    ],
    resolve: { alias: { "@": join(root, "packages/ui/src") } },
    optimizeDeps: { entries: [entry.slice(1)] },
    server: { host: "127.0.0.1", port: 0, hmr: false },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch(
      process.env.CHROME_EXECUTABLE_PATH
        ? { executablePath: process.env.CHROME_EXECUTABLE_PATH }
        : { channel: "chrome" },
    );
    for (const width of [390, 1200])
      for (const theme of ["light", "dark"]) {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        const errors = [];
        page.on("pageerror", (error) => errors.push(String(error)));
        await page.addInitScript(() => {
          window.collectCsvSpans = (root) => {
            const spans = [];
            const walk = (node) => {
              for (const child of node.querySelectorAll("*")) {
                if (child.shadowRoot) walk(child.shadowRoot);
                if (child.tagName === "SPAN" && child.children.length === 0) {
                  const text = child.textContent?.trim();
                  // 行号是纯数字 span，不属于 CSV 单元格。
                  if (text && !/^\d+$/.test(text)) spans.push(child);
                }
              }
            };
            walk(root);
            return spans;
          };
        });
        await page.goto(`${server.resolvedUrls.local[0]}fixture?theme=${theme}&locale=zh-CN`, {
          timeout: 120000,
          waitUntil: "domcontentloaded",
        });
        const csvBlock = page.locator('[data-language="csv"]').first();
        await csvBlock.waitFor();
        await page.waitForFunction(() => {
          const code = document.querySelectorAll('[data-language="csv"]')[1];
          return code ? collectCsvSpans(code).length > 4 : false;
        });

        // 1. Shiki csv 语法按列着色：首行各列颜色互不相同。
        const rainbowColors = await readCsvCellColors(page);
        assert.ok(rainbowColors.length >= 4, "CSV 首行必须渲染出至少 4 个单元格");
        assert.ok(
          new Set(rainbowColors).size >= 3,
          `CSV 列颜色必须不同，实际=${JSON.stringify(rainbowColors)}`,
        );

        // 2. 对话区没有彩虹开关。
        assert.equal(await page.locator("[data-rainbow-csv-toggle]").count(), 0);

        assert.deepEqual(errors, []);
        await page.screenshot({
          path: join(artifacts, `${width}-${theme}.png`),
          fullPage: true,
        });
        await page.close();
      }
  } finally {
    await browser?.close();
    await server?.close();
  }
});

function readCsvCellColors(page) {
  return page.evaluate(() => {
    const code = document.querySelectorAll('[data-language="csv"]')[1];
    if (!code) return [];
    return collectCsvSpans(code)
      .slice(0, 4)
      .map((span) => getComputedStyle(span).color);
  });
}
