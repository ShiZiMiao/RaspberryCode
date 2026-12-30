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
const entry = "/packages/ui/test/browser/manual-review/pending/update-release-notes.fixture.tsx";
const artifacts = join(root, "packages/desktop/.e2e-artifacts/update-release-notes-browser");
let server, browser, origin;

before(async () => {
  await mkdir(artifacts, { recursive: true });
  server = await createServer({
    root,
    configFile: false,
    cacheDir: join(root, "node_modules/.vite-update-release-notes"),
    plugins: [
      react(),
      tailwindcss(),
      {
        name: "update-release-notes-fixture",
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
  const warmup = await browser.newPage();
  await warmup.goto(`${origin}fixture?theme=light&locale=zh-CN`, { timeout: 240_000 });
  await warmup.locator("button").first().waitFor({ timeout: 60_000 });
  await warmup.close();
}, { timeout: 300_000 });

after(async () => {
  await browser?.close();
  await server?.close();
});

for (const theme of ["light", "dark"])
  test(`update release notes hides download links ${theme}`, { timeout: 120_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 720, height: 520 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await page.goto(`${origin}fixture?theme=${theme}&locale=zh-CN`, { timeout: 120_000 });
      const trigger = page.locator("button").first();
      await trigger.waitFor();
      await trigger.hover();
      await page.getByText("应用内更新日志隐藏下载地址章节").first().waitFor({ timeout: 15_000 });
      assert.equal(await page.getByText("RaspberryCode-9.9.9-win-x64.exe").count(), 0);
      assert.equal(await page.getByText("下载地址", { exact: true }).count(), 0);
      assert.deepEqual(errors, []);
      await page.screenshot({ path: join(artifacts, `${theme}.png`) });
    } finally {
      await page.close();
    }
  });
