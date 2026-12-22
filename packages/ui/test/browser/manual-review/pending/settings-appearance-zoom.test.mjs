import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright-core";

const root = fileURLToPath(new URL("../../../../../../", import.meta.url));
const entry =
  "/packages/ui/test/browser/manual-review/pending/settings-appearance-zoom.fixture.tsx";
const zoomRow = '[data-settings-search-id="settings.uiZoom"]';
let server;
let browser;
let origin;

before(async () => {
  server = await createServer({
    root,
    configFile: false,
    plugins: [
      {
        name: "settings-appearance-zoom-fixture",
        enforce: "pre",
        load(id) {
          if (id.endsWith("/shortcuts/useShortcutBindings.ts"))
            return "export const useShortcutCommandLabel=(command)=>command==='zoomIn'?'Ctrl+=':command==='zoomOut'?'Ctrl+-':'Ctrl+0';";
        },
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (!req.url?.startsWith("/fixture?")) return next();
            res.setHeader("Content-Type", "text/html");
            res.end(
              await vite.transformIndexHtml(
                req.url,
                `<html><head><meta name="viewport" content="width=device-width, initial-scale=1" /></head><body><div id="root"></div><script type="module" src="${entry}"></script></body></html>`,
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
    server: { host: "127.0.0.1", port: 0, watch: null, hmr: false },
  });
  await server.listen();
  origin = server.resolvedUrls.local[0];
  browser = await chromium.launch(
    process.env.CHROME_EXECUTABLE_PATH
      ? { executablePath: process.env.CHROME_EXECUTABLE_PATH }
      : { channel: "chrome" },
  );
});

after(async () => {
  await browser?.close();
  await server?.close();
});

const waitForZoomPercent = (page, percent) =>
  page.waitForFunction(
    (expected) =>
      document
        .querySelector('[data-settings-search-id="settings.uiZoom"]')
        ?.textContent?.includes(expected) === true,
    percent,
  );

test("桌面端外观分区显示界面缩放并驱动桌面缩放命令", async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  try {
    await page.goto(`${origin}fixture?desktop=1&locale=zh-CN&theme=light`);
    const row = page.locator(zoomRow);
    await row.waitFor();
    assert.match(await row.textContent(), /界面缩放/);
    assert.match(await row.textContent(), /100%/);
    const buttons = row.locator("button");
    assert.equal(await buttons.count(), 3);
    assert.deepEqual(
      await buttons.evaluateAll((items) => items.map((item) => item.getAttribute("aria-label"))),
      ["缩小", "放大", "实际大小"],
    );
    assert.deepEqual(
      await buttons.evaluateAll((items) => items.map((item) => item.disabled)),
      [false, false, true],
    );

    await row.getByRole("button", { name: "放大" }).click();
    await waitForZoomPercent(page, "110%");
    assert.equal(await row.getByRole("button", { name: "实际大小" }).isDisabled(), false);

    await row.getByRole("button", { name: "缩小" }).click();
    await waitForZoomPercent(page, "100%");
    await row.getByRole("button", { name: "缩小" }).click();
    await waitForZoomPercent(page, "91%");
    await row.getByRole("button", { name: "实际大小" }).click();
    await waitForZoomPercent(page, "100%");

    assert.deepEqual(await page.evaluate(() => window.__zoomCommands), [
      "zoomIn",
      "zoomOut",
      "zoomOut",
      "resetZoom",
    ]);
  } finally {
    await page.close();
  }
});

test("桌面端界面缩放边界禁用态与 View 菜单一致", async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  try {
    await page.goto(`${origin}fixture?desktop=1&locale=zh-CN&theme=dark`);
    const row = page.locator(zoomRow);
    await row.waitFor();
    const zoomIn = row.getByRole("button", { name: "放大" });
    const zoomOut = row.getByRole("button", { name: "缩小" });
    for (let index = 0; index < 5; index += 1) await zoomIn.click();
    await waitForZoomPercent(page, "161%");
    assert.equal(await zoomIn.isDisabled(), true);
    for (let index = 0; index < 8; index += 1) await zoomOut.click();
    await waitForZoomPercent(page, "75%");
    assert.equal(await zoomOut.isDisabled(), true);
  } finally {
    await page.close();
  }
});

test("Web 不显示界面缩放行", async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  try {
    await page.goto(`${origin}fixture?desktop=0&locale=en-US&theme=light`);
    await page.locator('[data-settings-search-id="settings.uiFontSize"]').waitFor();
    assert.equal(await page.locator(zoomRow).count(), 0);
  } finally {
    await page.close();
  }
});

test("英文桌面端界面缩放文案与按钮", async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  try {
    await page.goto(`${origin}fixture?desktop=1&locale=en-US&theme=light`);
    const row = page.locator(zoomRow);
    await row.waitFor();
    assert.match(await row.textContent(), /Interface zoom/);
    assert.deepEqual(
      await row
        .locator("button")
        .evaluateAll((items) => items.map((item) => item.getAttribute("aria-label"))),
      ["Zoom out", "Zoom in", "Actual size"],
    );
  } finally {
    await page.close();
  }
});

test("侧边栏底部设置入口位于左侧并带文字，不再有头像偏好入口", async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  try {
    await page.goto(`${origin}fixture?desktop=1&locale=zh-CN&theme=light`);
    const footer = page.locator("footer");
    await footer.waitFor();
    assert.equal(await footer.locator("button").count(), 1);
    assert.equal(await footer.getByRole("button", { name: "偏好设置" }).count(), 0);
    const settingsButton = footer.getByRole("button", { name: "设置" });
    assert.equal(await settingsButton.count(), 1);
    assert.equal((await settingsButton.textContent())?.trim(), "设置");
    const geometry = await settingsButton.evaluate((button) => {
      const footer = button.closest("footer");
      const buttonRect = button.getBoundingClientRect();
      const footerRect = footer.getBoundingClientRect();
      const text = Array.from(button.querySelectorAll("span")).find(
        (item) => item.textContent?.trim() === "设置",
      );
      return {
        leftInset: Math.round(buttonRect.left - footerRect.left),
        rightInset: Math.round(footerRect.right - buttonRect.right),
        buttonWidth: Math.round(buttonRect.width),
        footerWidth: Math.round(footerRect.width),
        textLeftInset: text
          ? Math.round(text.getBoundingClientRect().left - buttonRect.left)
          : null,
      };
    });
    assert.equal(geometry.leftInset, 16);
    assert.equal(geometry.rightInset, 16);
    assert.ok(geometry.buttonWidth > geometry.footerWidth * 0.7);
    assert.ok(geometry.textLeftInset !== null && geometry.textLeftInset < geometry.buttonWidth / 2);
    await settingsButton.click();
    assert.equal(await page.evaluate(() => window.__settingsClicked), true);
  } finally {
    await page.close();
  }
});
