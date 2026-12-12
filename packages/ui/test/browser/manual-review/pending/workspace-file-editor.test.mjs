import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright-core";

// 浏览器验收（WFE-16/17、WFE-S4）：用真实编辑器组件 + 内存文件端口渲染，
// 覆盖只读原因、冲突弹窗、外部修改横幅、Markdown 模式条、手机视口和 5 种语言。
// 运行：node --test packages/ui/test/browser/manual-review/pending/workspace-file-editor.test.mjs
const root = fileURLToPath(new URL("../../../../../../", import.meta.url));
const entry = "/packages/ui/test/browser/manual-review/pending/workspace-file-editor.fixture.tsx";
const artifacts = join(root, "packages/desktop/.e2e-artifacts/workspace-file-editor-browser");
let server;
let browser;
let origin;

before(async () => {
  await mkdir(artifacts, { recursive: true });
  server = await createServer({
    root,
    configFile: false,
    plugins: [
      {
        name: "workspace-file-editor-fixture",
        enforce: "pre",
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (!req.url?.startsWith("/fixture?")) return next();
            res.setHeader("Content-Type", "text/html");
            res.end(
              await vite.transformIndexHtml(
                req.url,
                `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"/></head><body><div id="root"></div><script type="module" src="${entry}"></script></body></html>`,
              ),
            );
          });
        },
      },
      react(),
      tailwindcss(),
    ],
    resolve: { alias: { "@": `${root}packages/ui/src` } },
    optimizeDeps: { entries: [entry.slice(1)] },
    server: {
      host: "127.0.0.1",
      port: 0,
      hmr: false,
      watch: { ignored: ["**/packages/desktop/out/**", "**/.e2e-artifacts/**"] },
    },
  });
  await server.listen();
  origin = server.resolvedUrls.local[0];
  browser = await chromium.launch(
    process.env.CHROME_EXECUTABLE_PATH
      ? { executablePath: process.env.CHROME_EXECUTABLE_PATH }
      : { channel: "chrome" },
  );
  // 首次导航会触发 Vite 依赖预构建；放到 before 里预热，避免第一个用例被冷启动超时误伤。
  const warmup = await browser.newPage();
  try {
    await warmup.goto(`${origin}fixture?mode=remote-unsupported&locale=zh-CN`, {
      waitUntil: "load",
      timeout: 180_000,
    });
  } finally {
    await warmup.close();
  }
});

after(async () => {
  await browser?.close();
  await server?.close();
});

async function openFixture(page, query) {
  await page.goto(`${origin}fixture?${query}`);
}

const READONLY_NOTICE = '[data-testid="workspace-file-readonly-notice"]';
const CONFLICT_DIALOG = '[data-testid="workspace-file-conflict-dialog"]';
const EXTERNAL_CHANGE_BANNER = '[data-testid="workspace-file-external-change-banner"]';
const MARKDOWN_MODE_BAR = '[data-testid="workspace-markdown-mode-bar"]';

test("WFE-17 只读提示在深浅主题下可见", async () => {
  for (const theme of ["light", "dark"]) {
    const page = await browser.newPage({ viewport: { width: 1100, height: 844 } });
    try {
      await openFixture(page, `mode=remote-unsupported&theme=${theme}&locale=zh-CN`);
      const notice = page.locator(READONLY_NOTICE);
      await notice.waitFor();
      assert.match(await notice.innerText(), /远端服务版本过低/u);
      await page.screenshot({ path: join(artifacts, `readonly-${theme}.png`) });
    } finally {
      await page.close();
    }
  }
});

test("WFE-17 五种语言只读提示", async () => {
  const expected = {
    "zh-CN": "远端服务版本过低",
    "en-US": "The remote service is too old",
    "ja-JP": "リモートサービスのバージョンが古い",
    "ko-KR": "원격 서비스 버전이 낮습니다",
    "ru-RU": "Версия удалённой службы устарела",
  };
  for (const [locale, text] of Object.entries(expected)) {
    const page = await browser.newPage({ viewport: { width: 1100, height: 844 } });
    try {
      await openFixture(page, `mode=remote-unsupported&locale=${locale}`);
      const notice = page.locator(READONLY_NOTICE);
      await notice.waitFor();
      assert.ok((await notice.innerText()).includes(text), locale);
    } finally {
      await page.close();
    }
  }
});

test("WFE-16 手机视口只读且不挂载编辑器", async () => {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    await openFixture(page, "mode=mobile&locale=zh-CN");
    const notice = page.locator(READONLY_NOTICE);
    await notice.waitFor();
    assert.match(await notice.innerText(), /手机端当前仅支持查看文件/u);
    assert.equal(await page.locator(".cm-content").count(), 0);
    await page.screenshot({ path: join(artifacts, "mobile-readonly.png") });
  } finally {
    await page.close();
  }
});

test("WFE-S4 旧远端 Host 缺少写能力时不回退读取本地文件", async () => {
  const page = await browser.newPage({ viewport: { width: 1100, height: 844 } });
  try {
    await openFixture(page, "mode=remote-unsupported&locale=zh-CN");
    await page.locator(READONLY_NOTICE).waitFor();
    assert.equal(await page.evaluate(() => window.__fixture.readCalls), 0);
    assert.equal(await page.locator(".cm-content").count(), 0);
  } finally {
    await page.close();
  }
});

test("WFE-17 保存冲突弹窗提供取消、另存为和重新加载", async () => {
  const page = await browser.newPage({ viewport: { width: 1100, height: 844 } });
  try {
    await openFixture(page, "mode=conflict&locale=zh-CN");
    const editor = page.locator(".cm-content");
    await editor.waitFor();
    await editor.click();
    await page.keyboard.type("draft");
    await page.keyboard.press("Control+s");
    const dialog = page.locator(CONFLICT_DIALOG);
    await dialog.waitFor();
    assert.ok((await dialog.locator("button").count()) >= 3);
    await page.screenshot({ path: join(artifacts, "conflict-dialog.png") });
  } finally {
    await page.close();
  }
});

test("WFE-17 冲突弹窗另存为把草稿交给平台保存", async () => {
  const page = await browser.newPage({ viewport: { width: 1100, height: 844 } });
  try {
    await openFixture(page, "mode=conflict&locale=zh-CN");
    const editor = page.locator(".cm-content");
    await editor.waitFor();
    await editor.click();
    await page.keyboard.type("draft");
    await page.keyboard.press("Control+s");
    const dialog = page.locator(CONFLICT_DIALOG);
    await dialog.waitFor();
    await page.locator('[data-testid="workspace-file-conflict-save-as"]').click();
    await dialog.waitFor({ state: "detached" });
    const calls = await page.evaluate(() => window.__fixture.saveFileCalls);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].suggestedName, "note.txt");
    assert.ok(calls[0].content.includes("draft"), calls[0].content);
  } finally {
    await page.close();
  }
});

test("WFE-17 外部修改横幅提供保留和重新加载", async () => {
  const page = await browser.newPage({ viewport: { width: 1100, height: 844 } });
  try {
    await openFixture(page, "mode=editable&locale=zh-CN");
    const editor = page.locator(".cm-content");
    await editor.waitFor();
    await editor.click();
    await page.keyboard.type("draft");
    await page.evaluate(() => window.__fixture.emitExternalChange());
    const banner = page.locator(EXTERNAL_CHANGE_BANNER);
    await banner.waitFor();
    assert.equal(await banner.locator("button").count(), 2);
    await page.screenshot({ path: join(artifacts, "external-change-banner.png") });
  } finally {
    await page.close();
  }
});

test("WFE-17 Markdown 模式条提供可视化与源码切换", async () => {
  const page = await browser.newPage({ viewport: { width: 1100, height: 844 } });
  try {
    await openFixture(page, "mode=markdown&locale=zh-CN");
    const bar = page.locator(MARKDOWN_MODE_BAR);
    await bar.waitFor();
    const text = await bar.innerText();
    assert.ok(text.includes("可视化"), text);
    assert.ok(text.includes("源码"), text);
    await page.screenshot({ path: join(artifacts, "markdown-mode-bar.png") });
  } finally {
    await page.close();
  }
});
