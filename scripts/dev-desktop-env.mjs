import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { isRealComputerUseProducerInstalled } from "../packages/desktop/scripts/computer-use-producer.mjs";
import { resolveDevDesktopWindowsCuaEnv } from "./dev-desktop-cua-env.mjs";
import { withPinnedNodePath } from "./mise-toolchain-env.mjs";
import { quoteArgsForWindowsShell } from "./spawn-command.mjs";

const requestedEnv = process.argv[2]?.trim().toLowerCase();
const agentBytecode = process.argv.slice(3).includes("--agent-bytecode");
if (requestedEnv !== "test" && requestedEnv !== "production") {
  console.error("Usage: node scripts/dev-desktop-env.mjs <test|production> [--agent-bytecode]");
  process.exit(1);
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pnpmCommand = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
// 分享/远控依赖本地 share Worker；dev 启动时自动拉起，避免「share service is not configured」。
const LOCAL_SHARE_BASE_URL = "http://127.0.0.1:8787";
const LOCAL_SHARE_REGISTRATION_TOKEN = "dev-registration-token";
const shareDevEnv = {
  RASPBERRYCODE_SHARE_API_BASE:
    process.env.RASPBERRYCODE_SHARE_API_BASE?.trim() || LOCAL_SHARE_BASE_URL,
  RASPBERRYCODE_SHARE_REGISTRATION_TOKEN:
    process.env.RASPBERRYCODE_SHARE_REGISTRATION_TOKEN?.trim() ||
    LOCAL_SHARE_REGISTRATION_TOKEN,
};
let localShareService = null;

async function isShareServiceReady(baseUrl) {
  try {
    // capabilities 需要鉴权，401 也说明 Worker 已经就绪；只把网络失败视为未就绪。
    await fetch(`${baseUrl}/shares/capabilities`, {
      signal: AbortSignal.timeout(1500),
    });
    return true;
  } catch {
    return false;
  }
}

async function ensureLocalShareService() {
  const baseUrl = shareDevEnv.RASPBERRYCODE_SHARE_API_BASE;
  if (!/^http:\/\/127\.0\.0\.1:8787\/?$/u.test(baseUrl)) return;
  if (await isShareServiceReady(baseUrl)) {
    console.log(`[dev] local share service already running at ${baseUrl}`);
    return;
  }
  console.log(`[dev] starting local share service at ${baseUrl}`);
  const child = spawn(
    pnpmCommand,
    ["dlx", "wrangler", "dev", "--local", "--port", "8787", "--inspector-port", "9230"],
    {
      cwd: join(repoRoot, "apps", "share-cloudflare"),
      env: process.env,
      stdio: "inherit",
      shell: process.platform === "win32",
    },
  );
  localShareService = child;
  child.on("error", (error) => {
    console.warn(`[dev] local share service failed to start: ${error.message}`);
  });
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (await isShareServiceReady(baseUrl)) {
      console.log(`[dev] local share service ready at ${baseUrl}`);
      return;
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  }
  console.warn("[dev] local share service did not become ready within 90s");
}

function stopLocalShareService() {
  const child = localShareService;
  localShareService = null;
  if (!child || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  child.kill("SIGTERM");
}
// Computer Use Helper 只由真实 producer 提供；开源占位包下不构建 Helper、不注入 Helper 环境。
// 见 docs/desktop/computer-use-producer-detection.md。
const hasComputerUseProducer = isRealComputerUseProducerInstalled({
  desktopPackageRoot: join(repoRoot, "packages", "desktop"),
});
const computerUseDevEnv = hasComputerUseProducer ? await resolveComputerUseDevEnv() : {};

async function resolveComputerUseDevEnv() {
  const { DEV_HELPER_APP_NAME } = await import("@raspberrycode/raspberrycode-cua/broker/helperConstants");
  const sourceBuiltCuaHelperVersion = JSON.parse(
    readFileSync(join(repoRoot, "package.json"), "utf8"),
  ).version;
  if (typeof sourceBuiltCuaHelperVersion !== "string" || !sourceBuiltCuaHelperVersion.trim()) {
    throw new Error("Root package.json must define the Dev Computer Use Helper version");
  }
  const sourceBuiltCuaHelperApp = join(
    repoRoot,
    "packages",
    "desktop",
    "dist-cua-helper",
    DEV_HELPER_APP_NAME,
  );
  return {
    // Standard dev launch must test the Helper built from this checkout.
    // Falling back to ~/.raspberrycode can silently reuse a same-version stale
    // Helper and make native changes appear verified when they never ran.
    RASPBERRYCODE_CUA_BUNDLED_HELPER_APP_PATH: sourceBuiltCuaHelperApp,
    RASPBERRYCODE_CUA_HELPER_VERSION: sourceBuiltCuaHelperVersion,
    // Keep Dev Desktop separate from signed Stable/Preview and standalone MCP installs.
    RASPBERRYCODE_CUA_HELPER_INSTALL_VARIANT: "dev-desktop",
    // 修复原因：仅传 bundled path 不会进入 unsigned-local 的同版本内容刷新分支，
    // 导致标准 dev 启动继续复用 ~/.raspberrycode 中 native ABI 已过期的 Helper。
    ...(process.platform === "darwin" ? { RASPBERRYCODE_CUA_HELPER_ALLOW_UNSIGNED_LOCAL: "1" } : {}),
    // Windows 侧对应物：缺省把 CUA runtime 绑到本 checkout 已安装的 producer，
    // 否则 host 会去读 dev 下不存在的 resources/tools/cua-helper。见 dev-desktop-cua-env.mjs。
    ...resolveDevDesktopWindowsCuaEnv({
      platform: process.platform,
      repoRoot,
      env: process.env,
    }),
  };
}

function run(command, args) {
  return new Promise((resolveRun, rejectRun) => {
    // Windows 下 shell:true 只按空格拼接参数；仓库路径含空格（如 D:\my repo\...）时
    // node <script> 的脚本路径会被 cmd 截断成 D:\my 并报 Cannot find module，因此先补引号。
    const spawnArgs = process.platform === "win32" ? quoteArgsForWindowsShell(args) : args;
    const child = spawn(command, spawnArgs, {
      cwd: repoRoot,
      env: withPinnedNodePath(
        {
          ...process.env,
          RASPBERRYCODE_ENV: requestedEnv,
          RASPBERRYCODE_DESKTOP_AGENT_BYTECODE: agentBytecode ? "1" : "0",
          ...shareDevEnv,
          ...computerUseDevEnv,
        },
        process.execPath,
      ),
      stdio: "inherit",
      // Windows .cmd/.bat executables (pnpm.cmd, npm.cmd, etc.) require shell: true
      shell: process.platform === "win32",
    });

    child.on("error", rejectRun);
    child.on("exit", (code, signal) => {
      if (code === 0) {
        resolveRun();
        return;
      }
      rejectRun(
        new Error(
          signal
            ? `${command} exited with signal ${signal}`
            : `${command} exited with code ${code ?? "unknown"}`,
        ),
      );
    });
  });
}

try {
  // 分享/远控是 dev 验收的一部分：先拉起本地 share Worker，再启动桌面 App。
  await ensureLocalShareService();
  if (process.platform === "darwin" && hasComputerUseProducer) {
    await run(process.execPath, [
      resolve(repoRoot, "scripts/build-cua-helper-app.mjs"),
      "--allow-unsigned-launcher-local-dev",
    ]);
  }
  // The public dev scripts delegate here instead of invoking the package's
  // `dev` lifecycle directly, so pnpm will not run `pre-dev` automatically.
  // Preserve its runtime-asset preparation and stale `out` cleanup explicitly
  // before rebuilding bundles or starting Electron.
  await run(pnpmCommand, ["--filter", "@raspberrycode/desktop", "pre-dev"]);
  // On Windows, use "node" (resolved via PATHEXT) to avoid "C:\Program Files\..." space issues
  await run(process.platform === "win32" ? "node" : process.execPath, [
    resolve(repoRoot, "scripts/build-desktop-agent-cli.mjs"),
  ]);
  if (agentBytecode) {
    await run(process.platform === "win32" ? "node" : process.execPath, [
      resolve(repoRoot, "scripts/build-desktop-agent-bytecode.mjs"),
    ]);
  }
  await run(pnpmCommand, ["--filter", "@raspberrycode/desktop", "dev:runtime"]);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  stopLocalShareService();
}
