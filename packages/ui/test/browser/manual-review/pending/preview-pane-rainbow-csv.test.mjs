import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright-core";

// 真实 PreviewPane CodeContent：验证标签页 CSV 使用同一 Shiki csv 语法、右上角悬浮开关和关闭后的纯文本视图。
test("preview pane rainbow csv columns and hover toggle", { timeout: 240000 }, async () => {
  const root = fileURLToPath(new URL("../../../../../../", import.meta.url));
  const entry =
    "/packages/ui/test/browser/manual-review/pending/preview-pane-rainbow-csv.fixture.tsx";
  const artifacts = join(root, "packages/desktop/.e2e-artifacts/preview-pane-rainbow-csv");
  await mkdir(artifacts, { recursive: true });
  const server = await createServer({
    root,
    configFile: false,
    plugins: [
      {
        name: "preview-pane-rainbow-csv",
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
          const block = document.querySelector('[data-language="csv"]');
          return block ? collectCsvSpans(block).length > 4 : false;
        });

        // 1. Shiki csv 语法按列着色：首行各列颜色互不相同。
        const rainbowColors = await readCsvCellColors(page);
        assert.ok(rainbowColors.length >= 4, "CSV 首行必须渲染出至少 4 个单元格");
        assert.ok(
          new Set(rainbowColors).size >= 3,
          `CSV 列颜色必须不同，实际=${JSON.stringify(rainbowColors)}`,
        );

        // 2. 开关默认隐藏，位于预览内容区右上角。
        const toggle = page.locator("[data-rainbow-csv-toggle]");
        assert.equal(await toggle.count(), 1);
        assert.equal(await readOpacity(toggle), 0);
        const placement = await page.evaluate(() => {
          const host = document.querySelector('[data-testid="preview-host"]');
          const toggleElement = document.querySelector("[data-rainbow-csv-toggle]");
          if (!host || !toggleElement) return null;
          const hostRect = host.getBoundingClientRect();
          const toggleRect = toggleElement.getBoundingClientRect();
          return {
            rightGap: hostRect.right - toggleRect.right,
            topGap: toggleRect.top - hostRect.top,
          };
        });
        assert.ok(placement, "找不到预览内容区或开关");
        assert.ok(placement.rightGap >= 0 && placement.rightGap < 48, "开关必须贴近内容区右上角");
        assert.ok(placement.topGap >= 0 && placement.topGap < 48, "开关必须位于内容区顶部");

        // 3. 悬浮显示 80% 透明度，移开后隐藏。
        await toggle.hover();
        await waitForOpacity(page, 0.8);
        await page.mouse.move(2, 2);
        await waitForOpacity(page, 0);

        // 4. 关闭彩虹后同一文件退回 log 语法（列颜色收敛），再次开启恢复彩虹列。
        await toggle.hover();
        await waitForOpacity(page, 0.8);
        const switchControl = toggle.locator('[role="switch"]');
        assert.equal(await switchControl.getAttribute("aria-checked"), "true");
        await switchControl.click();
        await page.waitForFunction(
          () => document.querySelectorAll('[data-language="log"]').length > 0,
        );
        assert.equal(await switchControl.getAttribute("aria-checked"), "false");
        await toggle.hover();
        await waitForOpacity(page, 0.8);
        await switchControl.click();
        await page.waitForFunction(
          () => document.querySelectorAll('[data-language="csv"]').length >= 1,
        );
        assert.equal(await switchControl.getAttribute("aria-checked"), "true");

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
    const block = document.querySelector('[data-language="csv"]');
    if (!block) return [];
    return collectCsvSpans(block)
      .slice(0, 4)
      .map((span) => getComputedStyle(span).color);
  });
}

async function readOpacity(locator) {
  return locator.evaluate((element) => Number.parseFloat(getComputedStyle(element).opacity));
}

async function waitForOpacity(page, expected) {
  await page.waitForFunction((expectedOpacity) => {
    const element = document.querySelector("[data-rainbow-csv-toggle]");
    if (!element) return false;
    const opacity = Number.parseFloat(getComputedStyle(element).opacity);
    return Math.abs(opacity - expectedOpacity) < 0.02;
  }, expected);
}
