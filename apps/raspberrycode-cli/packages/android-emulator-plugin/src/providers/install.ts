import { createWriteStream } from "node:fs";
import { access, mkdir, readdir, rename, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { brief, ok, run } from "../lib/run.js";
import {
  androidApiLevel,
  androidBuildToolsVersion,
  androidSystemImageAbi,
  androidSystemImagePackage,
  androidSystemImageVariant,
  javaMajorVersion,
} from "./config.js";
import { preflight, environmentReady } from "./preflight.js";
import { findTool, sdkRoot } from "./sdk.js";

/**
 * 启动插件时自动补齐 Android 开发环境。
 *
 * 设计取舍：
 * - 只安装到插件自有目录（默认 `~/.raspberrycode/android-sdk`），不写系统目录，避免权限与卸载残留。
 * - 每一步都先检查再执行，重复启动不会重复下载。
 * - 下载与安装都在后台执行，不阻塞 MCP 握手；进度通过 stderr 与 `android_ensure_environment` 返回。
 * - 用户可通过 `auto_install` 配置关闭自动安装。
 */

const CMDLINE_TOOLS_VERSION = "11076708";
const CMDLINE_TOOLS_URLS: Partial<Record<NodeJS.Platform, string>> = {
  win32: `https://dl.google.com/android/repository/commandlinetools-win-${CMDLINE_TOOLS_VERSION}_latest.zip`,
  darwin: `https://dl.google.com/android/repository/commandlinetools-mac-${CMDLINE_TOOLS_VERSION}_latest.zip`,
};
const SDK_PACKAGE_TIMEOUT_MS = 30 * 60 * 1000;
const DOWNLOAD_TIMEOUT_MS = 30 * 60 * 1000;

export type EnsureStepStatus = "start" | "done" | "skip" | "error";

export type EnsureStep = {
  step: string;
  status: EnsureStepStatus;
  detail?: string;
};

export type EnsureResult = {
  ok: boolean;
  alreadyReady: boolean;
  sdkRoot?: string;
  steps: EnsureStep[];
  preflight?: Awaited<ReturnType<typeof preflight>>;
};

type EnsureOptions = {
  log?: (step: EnsureStep) => void;
};

let backgroundRun: Promise<EnsureResult> | undefined;
let lastResult: EnsureResult | undefined;

export function autoInstallEnabled(): boolean {
  const value = process.env.ANDROID_PLUGIN_AUTO_INSTALL?.trim().toLowerCase();
  return value !== "0" && value !== "false" && value !== "off";
}

/** 插件启动时调用：只跑一次，失败不抛出，避免影响 MCP 握手。 */
export function ensureEnvironmentInBackground(): void {
  if (!autoInstallEnabled() || backgroundRun) return;
  backgroundRun = ensureEnvironment({
    log: (step) => {
      process.stderr.write(`[android-emulator] ${step.step}: ${step.status}${step.detail ? ` — ${step.detail}` : ""}\n`);
    },
  })
    .then((result) => {
      lastResult = result;
      return result;
    })
    .catch((error: unknown) => {
      const result: EnsureResult = {
        ok: false,
        alreadyReady: false,
        steps: [{ step: "auto-install", status: "error", detail: String(error) }],
      };
      lastResult = result;
      process.stderr.write(`[android-emulator] auto-install failed: ${String(error)}\n`);
      return result;
    });
}

export function environmentInstallState(): { running: boolean; last?: EnsureResult } {
  return { running: Boolean(backgroundRun) && lastResult === undefined, last: lastResult };
}

export async function ensureEnvironment(options: EnsureOptions = {}): Promise<EnsureResult> {
  const steps: EnsureStep[] = [];
  const report = (step: string, status: EnsureStepStatus, detail?: string) => {
    const item: EnsureStep = { step, status, ...(detail ? { detail } : {}) };
    steps.push(item);
    options.log?.(item);
  };

  const before = await preflight();
  if (environmentReady(before.checks)) {
    report("preflight", "skip", "environment already ready");
    return { ok: true, alreadyReady: true, sdkRoot: await sdkRoot(), steps, preflight: before };
  }

  const root = (await sdkRoot()) ?? defaultSdkRoot();
  await mkdir(root, { recursive: true });
  process.env.ANDROID_HOME = root;
  process.env.ANDROID_SDK_ROOT = root;
  report("sdk-root", "done", root);

  await ensureJdk(root, report);
  await ensureCommandLineTools(root, report);
  await acceptLicenses(root, report);
  await installSdkPackages(root, report);
  await ensureAvd(root, report);

  const after = await preflight();
  const ready = environmentReady(after.checks);
  report("preflight", ready ? "done" : "error", ready ? "environment ready" : "environment still incomplete");
  return { ok: ready, alreadyReady: false, sdkRoot: root, steps, preflight: after };
}

function defaultSdkRoot(): string {
  return path.join(os.homedir(), ".raspberrycode", "android-sdk");
}

async function ensureJdk(root: string, report: (step: string, status: EnsureStepStatus, detail?: string) => void): Promise<void> {
  const major = javaMajorVersion();
  const target = path.join(root, `jdk-${major}`);
  if (await exists(path.join(target, "bin", javaBin()))) {
    process.env.JAVA_HOME = target;
    report("jdk", "skip", target);
    return;
  }
  const configured = process.env.JAVA_HOME?.trim();
  if (configured && (await exists(path.join(configured, "bin", javaBin())))) {
    report("jdk", "skip", configured);
    return;
  }
  const url = correttoUrl(major);
  if (!url) {
    report("jdk", "error", `unsupported platform: ${process.platform}/${process.arch}`);
    return;
  }
  report("jdk", "start", url);
  const archive = path.join(root, "downloads", `jdk-${major}${archiveExtension()}`);
  await download(url, archive);
  const staging = path.join(root, "downloads", `jdk-${major}-staging`);
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  await extract(archive, staging);
  const extracted = await singleDirectory(staging);
  if (!extracted) {
    report("jdk", "error", "downloaded JDK archive did not contain a JDK directory");
    return;
  }
  await rm(target, { recursive: true, force: true });
  await rename(extracted, target);
  // 解压目录与目标目录内容重复，安装成功后立即清理，避免多占一份数百 MB 空间。
  await rm(staging, { recursive: true, force: true });
  process.env.JAVA_HOME = target;
  report("jdk", "done", target);
}

/**
 * 使用 Amazon Corretto 的直连 CDN：Adoptium 会 302 到 github.com，
 * 在部分网络环境下 github.com 不可达，导致 JDK 下载失败。
 */
function correttoUrl(major: string): string | undefined {
  if (process.platform === "win32") {
    return `https://corretto.aws/downloads/latest/amazon-corretto-${major}-x64-windows-jdk.zip`;
  }
  if (process.platform === "darwin") {
    const arch = process.arch === "arm64" ? "aarch64" : "x64";
    return `https://corretto.aws/downloads/latest/amazon-corretto-${major}-${arch}-macos-jdk.tar.gz`;
  }
  return undefined;
}

function archiveExtension(): string {
  return process.platform === "win32" ? ".zip" : ".tar.gz";
}

async function ensureCommandLineTools(root: string, report: (step: string, status: EnsureStepStatus, detail?: string) => void): Promise<void> {
  if (await findTool("sdkmanager")) {
    report("cmdline-tools", "skip", "sdkmanager already available");
    return;
  }
  const url = CMDLINE_TOOLS_URLS[process.platform];
  if (!url) {
    report("cmdline-tools", "error", `unsupported platform: ${process.platform}`);
    return;
  }
  report("cmdline-tools", "start", url);
  const archive = path.join(root, "downloads", "commandlinetools.zip");
  await download(url, archive);
  const staging = path.join(root, "downloads", "commandlinetools-staging");
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  await extract(archive, staging);
  const extracted = path.join(staging, "cmdline-tools");
  if (!(await exists(extracted))) {
    report("cmdline-tools", "error", "downloaded archive did not contain cmdline-tools");
    return;
  }
  const target = path.join(root, "cmdline-tools", "latest");
  await rm(target, { recursive: true, force: true });
  await mkdir(path.dirname(target), { recursive: true });
  await rename(extracted, target);
  await rm(staging, { recursive: true, force: true });
  report("cmdline-tools", "done", target);
}

async function acceptLicenses(root: string, report: (step: string, status: EnsureStepStatus, detail?: string) => void): Promise<void> {
  const sdkmanager = await findTool("sdkmanager");
  if (!sdkmanager) {
    report("licenses", "error", "sdkmanager not found");
    return;
  }
  report("licenses", "start");
  const result = await run([sdkmanager, "--licenses"], {
    env: sdkEnv(root),
    input: `${"y\n".repeat(64)}`,
    timeout: 5 * 60 * 1000,
  });
  report("licenses", ok(result) ? "done" : "error", ok(result) ? undefined : brief(result, 800));
}

async function installSdkPackages(root: string, report: (step: string, status: EnsureStepStatus, detail?: string) => void): Promise<void> {
  const sdkmanager = await findTool("sdkmanager");
  if (!sdkmanager) {
    report("sdk-packages", "error", "sdkmanager not found");
    return;
  }
  const packages = [
    "platform-tools",
    "emulator",
    `platforms;android-${androidApiLevel()}`,
    `build-tools;${androidBuildToolsVersion()}`,
    androidSystemImagePackage(),
  ];
  report("sdk-packages", "start", packages.join(", "));
  const result = await run([sdkmanager, "--install", ...packages], {
    env: sdkEnv(root),
    input: `${"y\n".repeat(64)}`,
    timeout: SDK_PACKAGE_TIMEOUT_MS,
  });
  report("sdk-packages", ok(result) ? "done" : "error", ok(result) ? undefined : brief(result, 1200));
}

async function ensureAvd(root: string, report: (step: string, status: EnsureStepStatus, detail?: string) => void): Promise<void> {
  const avdmanager = await findTool("avdmanager");
  if (!avdmanager) {
    report("avd", "error", "avdmanager not found");
    return;
  }
  const list = await run([avdmanager, "list", "avd"], { env: sdkEnv(root), timeout: 30_000 });
  if (ok(list) && /Name:\s*\S+/u.test(list.stdout)) {
    report("avd", "skip", "AVD already exists");
    return;
  }
  const name = process.env.ANDROID_PLUGIN_DEFAULT_AVD?.trim() || "medium_phone";
  report("avd", "start", name);
  const result = await run(
    [avdmanager, "create", "avd", "-n", name, "-k", androidSystemImagePackage(), "-d", "pixel_6", "--force"],
    { env: sdkEnv(root), input: "no\n", timeout: 2 * 60 * 1000 },
  );
  report("avd", ok(result) ? "done" : "error", ok(result) ? name : brief(result, 800));
}

function sdkEnv(root: string): Record<string, string | undefined> {
  const java = process.env.JAVA_HOME;
  return {
    ANDROID_HOME: root,
    ANDROID_SDK_ROOT: root,
    JAVA_HOME: java,
    PATH: [
      java ? path.join(java, "bin") : undefined,
      path.join(root, "platform-tools"),
      path.join(root, "emulator"),
      path.join(root, "cmdline-tools", "latest", "bin"),
      process.env.PATH,
    ]
      .filter((item): item is string => Boolean(item))
      .join(path.delimiter),
  };
}

async function download(url: string, destination: string): Promise<void> {
  // 已下载的归档直接复用：安装失败重试时不必重新拉取数百 MB。
  if (await exists(destination)) {
    const stat = await statSize(destination);
    if (stat > 0) return;
  }
  await mkdir(path.dirname(destination), { recursive: true });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
  try {
    const response = await fetch(url, { redirect: "follow", signal: controller.signal });
    if (!response.ok || !response.body) {
      throw new Error(`Download failed (${response.status}): ${url}`);
    }
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(destination));
  } finally {
    clearTimeout(timer);
  }
}

async function statSize(file: string): Promise<number> {
  const { stat } = await import("node:fs/promises");
  return stat(file)
    .then((item) => item.size)
    .catch(() => 0);
}

async function extract(archive: string, destination: string): Promise<void> {
  if (process.platform === "win32") {
    // Windows 10+ 自带 bsdtar，同时支持 zip 与 tar.gz。
    // 不用 Expand-Archive：PowerShell 7 的 Archive 模块在 -Force 下会报
    // "Cannot find an overload for ExtractToDirectory and the argument count: 3"。
    const result = await run(["tar.exe", "-xf", archive, "-C", destination], {
      timeout: 10 * 60 * 1000,
    });
    if (!ok(result)) throw new Error(`tar failed: ${brief(result, 800)}`);
    return;
  }
  const result = archive.endsWith(".zip")
    ? await run(["unzip", "-q", archive, "-d", destination], { timeout: 10 * 60 * 1000 })
    : await run(["tar", "-xzf", archive, "-C", destination], { timeout: 10 * 60 * 1000 });
  if (!ok(result)) throw new Error(`extract failed: ${brief(result, 800)}`);
}

async function singleDirectory(root: string): Promise<string | undefined> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const directories = entries.filter((entry) => entry.isDirectory());
  return directories.length === 1 ? path.join(root, directories[0]!.name) : undefined;
}

async function exists(file: string): Promise<boolean> {
  return access(file)
    .then(() => true)
    .catch(() => false);
}

function javaBin(): string {
  return process.platform === "win32" ? "java.exe" : "java";
}

export { androidSystemImageAbi, androidSystemImageVariant };
