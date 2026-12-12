import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright-core";

const root = fileURLToPath(new URL("../../../../../../", import.meta.url));
const entry = "/packages/ui/test/browser/manual-review/pending/update-cancel-download.fixture.tsx";
const artifacts = join(root, "packages/desktop/.e2e-artifacts/update-cancel-download-browser");
let server, browser, origin;

before(async () => {
  await mkdir(artifacts, { recursive: true });
  server = await createServer({
    root,
    configFile: false,
    cacheDir: join(root, "node_modules/.vite-update-cancel-download"),
    plugins: [
      react(),
      tailwindcss(),
      {
        name: "update-cancel-download-fixture",
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (!req.url?.startsWith("/fixture?")) return next();
            res.setHeader("Content-Type", "text/html");
            res.end(
              await vite.transformIndexHtml(
                req.url,
                `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1" /></head><body><div id="root"></div><script type="module" src="${entry}"></script></body></html>`,
              ),
            );
          });
        },
      },
    ],
    resolve: { alias: { "@": `${root}packages/ui/src` } },
    optimizeDeps: { entries: [entry.slice(1)] },
    server: { host: "127.0.0.1", port: 0, hmr: false },
  });
  await server.listen();
  origin = server.resolvedUrls.local[0];
  browser = await chromium.launch(
    process.env.CHROME_EXECUTABLE_PATH
      ? { executablePath: process.env.CHROME_EXECUTABLE_PATH }
      : { channel: "chrome" },
  );
  // 首次页面加载会触发 Vite 依赖预构建，耗时远高于后续用例；先完整加载一次再跑断言。
  const warmup = await browser.newPage();
  await warmup.goto(`${origin}fixture?theme=light&locale=zh-CN`, { timeout: 240_000 });
  await warmup.getByRole("button", { name: "取消下载", exact: true }).waitFor({ timeout: 60_000 });
  await warmup.close();
}, { timeout: 300_000 });

after(async () => {
  await browser?.close();
  await server?.close();
});

for (const theme of ["light", "dark"])
  for (const locale of ["zh-CN", "en-US"])
    test(`update cancel download ${theme}/${locale}`, { timeout: 180_000 }, async () => {
      const page = await browser.newPage({ viewport: { width: 512, height: 600 } });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      try {
        await page.goto(`${origin}fixture?theme=${theme}&locale=${locale}`, { timeout: 120_000 });
        const cancelLabel = locale === "zh-CN" ? "取消下载" : "Cancel download";
        const downloadLabel = locale === "zh-CN" ? "下载更新" : "Download update";
        const cancelButton = page.getByRole("button", { name: cancelLabel, exact: true });
        await cancelButton.waitFor();
        await cancelButton.click();

        // 取消后 main 广播 update-available：弹窗必须回到可重试的下载前阶段。
        await page.getByRole("button", { name: downloadLabel, exact: true }).waitFor();
        assert.equal(await cancelButton.count(), 0, "取消后不应继续显示取消下载");
        assert.equal(await page.getByTestId("cancel-calls").textContent(), "1");
        assert.deepEqual(errors, []);
        await page.screenshot({ path: join(artifacts, `${theme}-${locale}.png`) });
      } finally {
        await page.close();
      }
    });
