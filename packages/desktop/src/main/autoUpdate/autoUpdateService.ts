/**
 * 客户端 GitHub 自更新服务（spec：specs/client-github-self-update.md）。
 *
 * 更新状态机（idle → checking → update-available → download-progress → update-downloaded）
 * 的唯一所有者：renderer 只消费 `UpdateStatePayload` 快照广播并下发命令，不派生第二份事实。
 * 更新源为 GitHub Releases（electron-updater 内置 github provider），更新源仓库固定为
 * ShiZiMiao/RaspberryCode，设置页不提供 owner/repo 修改入口。
 */
import { app } from "electron";
import { createRequire } from "node:module";
import { CancellationToken, type ProgressInfo, type UpdateDownloadedEvent, type UpdateInfo } from "electron-updater";
import { resolveCheckTimeoutMs, withCheckTimeout } from "./checkTimeout.js";
import { isElectronAppPackaged } from "../desktopElectronApp.js";
import { patchSingleRangeDifferential } from "./singleRangePatch.js";

/**
 * 检查超时的测试注入入口：实现已抽到 checkTimeout.ts（本文件触达 800 行上限）。
 * 这里重新导出，保持既有测试的导入路径不变。
 */
export { __setCheckTimeoutForTesting } from "./checkTimeout.js";

/**
 * 修复：electron-updater 的 `autoUpdater` 是 CJS 惰性 getter
 * （`Object.defineProperty(exports, "autoUpdater", { get: () => _autoUpdater || doLoadAutoUpdater() })`），
 * 且该模块只在 Electron 运行时才导出这个键。打包产物是 ESM，`import x from` / `import { autoUpdater }`
 * 在 Electron 的 ESM 互操作下都拿不到 getter 求值结果——此前拿到的是命名空间包装对象，
 * `updater.on(...)` 抛 `TypeError: ae.on is not a function`，把整条 app.whenReady() 启动链
 * 打断在首窗口之前（v0.1.0 Windows 实机：进程活着、窗口永不创建、点图标无反应）。
 * 用 createRequire 走 CJS 通路读取，getter 会被正确求值，拿到真正的 NsisUpdater 实例。
 */
const requireFromHere = createRequire(import.meta.url);

/**
 * 生产缺省的 updater 解析器；测试可通过 __setBundledAutoUpdaterResolverForTest 替换，
 * 避免 vi.mock 无法拦截 createRequire 的 CJS 通路（真实模块在无 electron 环境下会崩）。
 */
let bundledAutoUpdaterResolver = (): AutoUpdaterLike => {
  const module_ = requireFromHere("electron-updater") as { autoUpdater?: AutoUpdaterLike };
  const instance = module_.autoUpdater;
  if (!instance || typeof (instance as { on?: unknown }).on !== "function") {
    // 明确报错而不是把半个对象塞进启动链：调用方已有 try/catch 兜底为 non-fatal。
    throw new Error("electron-updater autoUpdater unavailable (missing .on)");
  }
  return instance;
};

/** 仅测试使用：替换生产缺省 upater 解析器，返回还原函数。 */
export function __setBundledAutoUpdaterResolverForTest(
  resolver: (() => AutoUpdaterLike) | null,
): () => void {
  const previous = bundledAutoUpdaterResolver;
  bundledAutoUpdaterResolver =
    resolver ??
    (() => {
      throw new Error("bundled auto updater resolver not configured");
    });
  return () => {
    bundledAutoUpdaterResolver = previous;
  };
}

function resolveBundledAutoUpdater(): AutoUpdaterLike {
  const instance = bundledAutoUpdaterResolver();
  applyLinuxSingleChannelPatch(instance);
  return instance;
}

/**
 * Linux 的 electron-updater 默认按架构选择 channel 文件：
 * x64 → latest-linux.yml，arm64 → latest-linux-arm64.yml。
 * Release 只维护一份合并清单，因此把 Linux 的 channel 前缀固定为 "-linux"，
 * 让两个架构都读 latest-linux.yml；文件内按文件名中的 arm64 选择对应 AppImage。
 */
export function applyLinuxSingleChannelPatch(
  updater: AutoUpdaterLike,
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform !== "linux") return;
  (updater as AutoUpdaterLike & { getChannelFilePrefix?: () => string }).getChannelFilePrefix =
    () => "-linux";
}
import type {
  AppSettings,
  AutoUpdatePreferences,
  PostUpdateReleaseNotesPayload,
  UpdateCheckResultPayload,
  UpdateStatePayload,
} from "@raspberrycode/shared";
import { DEFAULT_UPDATE_FEED_GITHUB } from "@raspberrycode/shared";
import { logger } from "../logger.js";
import type {
  AutoUpdaterLike,
  GithubFeedOptions,
  InitAutoUpdateServiceOptions,
  SettingServiceLike,
} from "./contract.js";
import {
  buildManualDownloadUrl,
  DEFAULT_UPDATE_MIRROR_PREFIX,
  evaluateDownloadHealth,
  shouldConfirmDownloadRoute,
  UpdateDownloadFallback,
  type DownloadHealth,
  type UpdateDownloadRoute,
} from "./updateMirror.js";

/** 单通道语义：跳过版本沿用 skippedElectronUpdateVersions.stable（读写兼容既有字段）。 */
// 常量定义随 isVersionSkipped 一起搬到 updatePayloads.ts，这里导入同一份，
// 避免两处各写一份 "stable" 字面量日后漂移。
import { SKIP_VERSION_CHANNEL } from "./updatePayloads.js";

/** 「自动更新」模式缓存（偏好事实仍在 setting.json，见 readPreferences）。 */
let autoUpdateMode = false;

/**
 * 是否处于「自动更新」静默模式（spec：specs/client-github-self-update.md 产品规则 7）。
 * 开启时：启动检查→自动差量下载→退出静默安装，UI 不出入口/动态菜单/提示。
 */
export function isAutoUpdateMode(): boolean {
  return autoUpdateMode;
}

// 单 Range 差分补丁（patchSingleRangeDifferential）已抽到 ./singleRangePatch.ts。

let settingService: SettingServiceLike | null = null;
let updater: AutoUpdaterLike | null = null;
let broadcastState: ((state: UpdateStatePayload) => void) | undefined;
let onBeforeQuitAndInstall: (() => void | Promise<void>) | undefined;
let enabled = false;
let currentVersion = "0.0.0";
let state: UpdateStatePayload = { kind: "idle", enabled: false };
/** 安装目标锁：非 idle 后迟到的检查/下载不得替换用户已选择的安装目标。 */
let quitAndInstallState: "idle" | "preparing" | "installing" | "recovering" = "idle";
let downloadCancellationToken: CancellationToken | null = null;
let downloadingVersion: string | null = null;
let availableUpdate: { version: string; releaseNotes?: PostUpdateReleaseNotesPayload } | null = null;
let silentCheckTimer: ReturnType<typeof setTimeout> | null = null;

/** 下载镜像三级回退状态（mirror → direct → manual）；由 webRequest 层读取。 */
const downloadFallback = new UpdateDownloadFallback();
/**
 * 下载看门狗：镜像“能连但很慢”时切下一级（spec 产品规则 10「慢速降级」）。
 * 只在下载阶段运行；检查阶段仍由 checkTimeout 收口。
 */
let downloadWatchdogTimer: ReturnType<typeof setInterval> | null = null;
let downloadStartedAt = 0;
let lastDownloadProgressAt = 0;
let lastTransferredBytes = 0;
/**
 * 下载尝试代次：慢速降级会 cancel 旧 token 并立即发起新下载。
 * 旧下载的 rejection 通过代次识别并忽略，避免把新下载的路线/状态打回。
 */
let downloadAttemptId = 0;
/**
 * 检查更新的降级重试是否正在进行。
 * 用于区分「一次全新的检查」与「同一次检查的降级重试」：前者从镜像起步，
 * 后者必须沿用已降级到的路线，否则会在 mirror 上无限循环。
 */
let checkRetryInFlight = false;
/**
 * 上一次已处理过的更新错误指纹（`状态:消息`）。
 * electron-updater 的同一失败会同时经 error 事件与 checkForUpdates 的 reject 到达，
 * 不去重会一次失败连降两级。
 */
let lastHandledUpdateError: string | null = null;
/**
 * 本次手动/自动检查收口时的最终失败原因（null 表示成功或未发生失败）。
 *
 * 为什么需要单独记录：`runCheck` 捕获错误后会把 state 归位到 `idle`，而 `idle`
 * 与「确实没有新版本」在状态机里无法区分。手动「检查更新」若只看 state，
 * 会把网络失败误报成「已是最新」，用户点了按钮却既无成功也无失败反馈
 * （spec 产品规则 6 要求六种结果 toast 都必须出现，含「检查失败」）。
 * 因此把失败原因从 `runCheck` 内部显式带出来，供 `checkForUpdateManually` 判定。
 */
let lastCheckFailure: string | null = null;
/** 当前生效的更新源仓库，供 manual 回退时拼 release 页面地址。 */
let feedOwner: string = DEFAULT_UPDATE_FEED_GITHUB.owner;
let feedRepo: string = DEFAULT_UPDATE_FEED_GITHUB.repo;

/**
 * 更新分发源前缀配置（由 setting.json 的 updateMirrorPrefix 决定）。
 *
 * 为什么是模块级可变值而不是常量：默认源是自建镜像，但镜像生命周期与
 * 网络可达性不受客户端控制。把前缀留在配置里，镜像失效时用户/构建期可切换而无需发版。
 * 空串表示禁用镜像、只走直连。
 *
 * 供 updateMirrorSession 读取的是 getUpdateMirrorPrefix() 的返回值。
 */
let mirrorPrefix: string = DEFAULT_UPDATE_MIRROR_PREFIX;

/**
 * 供 updateMirrorSession 的 getMirrorPrefix 回调读取（每次请求取最新值）。
 * 镜像前缀由 setting.json 的 updateMirrorPrefix 决定，运行期可切换。
 */
export function getUpdateMirrorPrefix(): string {
  return mirrorPrefix;
}

/** 下载阶段的回退状态查询入口（updateMirrorSession 接线时注入）。 */
export function getUpdateDownloadRoute() {
  return downloadFallback.currentRoute;
}

/**
 * 由 index.ts 注入的「按阶段切换 updater session 代理」实现。
 * 镜像与 GitHub 在此网络下互斥（镜像直连通/代理断，GitHub 反之），
 * 必须在请求发出前把代理切到与阶段匹配的模式。
 */
let updateSessionProxySync: ((route: UpdateDownloadRoute) => Promise<void>) | null = null;

export function registerUpdateSessionProxySync(
  sync: (route: UpdateDownloadRoute) => Promise<void>,
): void {
  updateSessionProxySync = sync;
}

/** 确保 updater session 的代理与当前阶段一致；未注入实现时为 no-op（保持旧行为）。 */
async function syncUpdateSessionProxy(route: UpdateDownloadRoute): Promise<void> {
  if (!updateSessionProxySync) return;
  try {
    await updateSessionProxySync(route);
  } catch (error) {
    logger.warn(`[auto-update] sync proxy for route=${route} failed:`, error);
  }
}

// ---------------------------------------------------------------------------
// 下载看门狗（慢速降级）
// ---------------------------------------------------------------------------

function clearDownloadWatchdog(): void {
  if (downloadWatchdogTimer) {
    clearInterval(downloadWatchdogTimer);
    downloadWatchdogTimer = null;
  }
}

function resetDownloadWatchdog(): void {
  clearDownloadWatchdog();
  downloadStartedAt = Date.now();
  lastDownloadProgressAt = downloadStartedAt;
  lastTransferredBytes = 0;
  downloadWatchdogTimer = setInterval(checkDownloadHealth, 1_000);
}

function checkDownloadHealth(): void {
  if (
    state.kind !== "download-progress" ||
    !downloadCancellationToken ||
    downloadCancellationToken.cancelled
  ) {
    clearDownloadWatchdog();
    return;
  }
  const now = Date.now();
  const health = evaluateDownloadHealth({
    elapsedMs: now - downloadStartedAt,
    transferredBytes: lastTransferredBytes,
    msSinceLastProgress: now - lastDownloadProgressAt,
  });
  if (health === "ok") return;
  abandonSlowDownload(health);
}

/**
 * 慢速/卡死时切下一级。
 *
 * 与 handleUpdaterError 的区别：这里不是“失败”，而是“能连但太慢”。
 * 必须先让旧下载的 rejection 失效（代次 +1）再 cancel，否则旧 catch 会走
 * settleCancelledDownload 把刚推进的路线 reset 回 mirror。
 */
function abandonSlowDownload(reason: Exclude<DownloadHealth, "ok">): void {
  if (state.kind !== "download-progress" || !downloadCancellationToken) return;
  // 已锁定路线（≥1MB 且速率达标）后不再因后续抖动换源，避免中途拼接损坏。
  if (downloadFallback.hasSucceeded) return;
  const failedRoute = downloadFallback.currentRoute;
  const nextRoute = downloadFallback.advance();
  logger.warn(
    `[auto-update] download ${reason} on ${failedRoute}; switching to ${nextRoute}`,
  );
  clearDownloadWatchdog();
  downloadAttemptId += 1;
  const staleToken = downloadCancellationToken;
  downloadCancellationToken = null;
  staleToken.cancel();

  if (nextRoute === "manual") {
    downloadingVersion = null;
    if (availableUpdate && quitAndInstallState === "idle") {
      nextState({
        kind: "update-available",
        enabled,
        version: availableUpdate.version,
        releaseNotes: availableUpdate.releaseNotes,
        manualDownloadRequired: true,
        manualDownloadUrl: buildManualDownloadUrl(feedOwner, feedRepo, availableUpdate.version),
      });
    } else if (quitAndInstallState === "idle") {
      nextState({ kind: "idle", enabled });
    }
    return;
  }
  if (!availableUpdate) {
    if (quitAndInstallState === "idle") nextState({ kind: "idle", enabled });
    return;
  }
  downloadingVersion = availableUpdate.version;
  downloadCancellationToken = new CancellationToken();
  const attemptId = downloadAttemptId;
  resetDownloadWatchdog();
  void (async () => {
    await syncUpdateSessionProxy(downloadFallback.currentRoute);
    try {
      await updater?.downloadUpdate(downloadCancellationToken);
    } catch (retryError) {
      if (attemptId !== downloadAttemptId) return;
      if (isCancellationError(retryError)) {
        settleCancelledDownload();
      } else {
        logger.warn(`[auto-update] slow-abandon retry rejected: ${String(retryError)}`);
      }
    }
  })();
}

// ---------------------------------------------------------------------------
// 纯函数（可单测）
// ---------------------------------------------------------------------------

/** 解析 GitHub 更新源：固定默认仓库，只消费正式 release，差量走单 Range。 */
export function resolveGithubFeedOptions(): GithubFeedOptions {
  return {
    provider: "github",
    owner: DEFAULT_UPDATE_FEED_GITHUB.owner,
    repo: DEFAULT_UPDATE_FEED_GITHUB.repo,
    releaseType: "release",
    useMultipleRangeRequest: false,
  };
}

// 以下纯函数已拆到 updatePayloads.ts（本文件触及 800 行架构上限）。
// 这里既 import（本文件内部要用）又 re-export（既有调用方与单测的 import 路径不变）。
// 注意：`export { x } from "./y"` 只做转发，**不会**在当前模块建立本地绑定，
// 所以必须有独立的 import，否则本文件内直接调用会报 is not defined。
import {
  buildReleaseNotesPayload,
  deriveManualCheckResultFromState,
  isVersionSkipped,
  resolveMirrorPrefix,
} from "./updatePayloads.js";
export {
  buildReleaseNotesPayload,
  deriveManualCheckResultFromState,
  isVersionSkipped,
} from "./updatePayloads.js";

function isCancellationError(error: unknown): boolean {
  return error instanceof Error && error.name === "CancellationError";
}

// ---------------------------------------------------------------------------
// 状态机内部
// ---------------------------------------------------------------------------

function nextState(next: UpdateStatePayload): void {
  state = next;
  broadcastState?.(next);
}

function releaseUpdateTargetLockForFailure(): void {
  // 只有安装准备/安装中的失败才需要恢复语义；普通检查失败不碰安装锁。
  if (quitAndInstallState === "preparing" || quitAndInstallState === "installing") {
    logger.warn(`[auto-update] update install failed at stage=${quitAndInstallState}`);
  }
}

async function readPreferences(): Promise<{
  autoDownloadAndInstallUpdates: boolean;
  skippedVersion: string | null;
}> {
  const settings = (await settingService?.get()) ?? ({} as AppSettings);
  // 偏好事实的唯一所有者是 setting.json；这里顺带刷新同步缓存供菜单投影使用。
  autoUpdateMode = settings.autoDownloadAndInstallUpdates === true;

  // 镜像语义（undefined / "" / 非空串）由 resolveMirrorPrefix 统一裁决，
  // 避免调用处各自判断导致「显式禁用镜像」被误当成「未配置」。
  mirrorPrefix = resolveMirrorPrefix(settings.updateMirrorPrefix, DEFAULT_UPDATE_MIRROR_PREFIX);

  return {
    autoDownloadAndInstallUpdates: autoUpdateMode,
    skippedVersion: settings.skippedElectronUpdateVersions?.[SKIP_VERSION_CHANNEL]?.trim() ?? null,
  };
}

function applyFeed(): void {
  const feed = resolveGithubFeedOptions();
  updater?.setFeedURL(feed);
  // 记录当前仓库：下载回退到 manual 时要用它拼 release 页面地址。
  feedOwner = feed.owner;
  feedRepo = feed.repo;
  logger.info(`[auto-update] github feed applied owner=${feed.owner} repo=${feed.repo}`);
}

function handleUpdateAvailable(info: UpdateInfo): void {
  if (quitAndInstallState !== "idle") {
    logger.warn(`[auto-update] ignore update-available: install target locked (${quitAndInstallState})`);
    return;
  }
  const releaseNotes = buildReleaseNotesPayload(info);
  availableUpdate = { version: info.version, releaseNotes };
  nextState({
    kind: "update-available",
    enabled,
    version: info.version,
    releaseNotes,
  });
  // 跳过版本与自动下载都以设置为准；两者都可能在同一事件里改变后续路径。
  void (async () => {
    const preferences = await readPreferences();
    if (isVersionSkipped(info.version, { skippedElectronUpdateVersions: { [SKIP_VERSION_CHANNEL]: preferences.skippedVersion ?? undefined } } as AppSettings)) {
      logger.info(`[auto-update] skipped version ignored: ${info.version}`);
      availableUpdate = null;
      nextState({ kind: "idle", enabled });
      return;
    }
    if (preferences.autoDownloadAndInstallUpdates) {
      downloadAvailableUpdate("auto");
    }
  })();
}

function handleDownloadProgress(progress: ProgressInfo): void {
  if (quitAndInstallState !== "idle") return;
  // 修复：取消后 electron-updater 可能补发旧下载流的 progress。
  // 若继续接收，UI 会从 update-available 被重新推回 download-progress，看起来像取消没生效。
  if (!downloadCancellationToken || downloadCancellationToken.cancelled) return;
  downloadingVersion = progress.total > 0 ? downloadingVersion : downloadingVersion;
  // 慢速降级：收到第一个字节不再立即锁定路线；只有 ≥1MB 且速率达标才锁定。
  // 否则镜像以 50KB/s 缓慢吐字节时，用户只能干等，永远不会切直连。
  lastDownloadProgressAt = Date.now();
  lastTransferredBytes = progress.transferred;
  if (
    shouldConfirmDownloadRoute({
      elapsedMs: lastDownloadProgressAt - downloadStartedAt,
      transferredBytes: progress.transferred,
      msSinceLastProgress: 0,
    })
  ) {
    downloadFallback.markSucceeded();
  }
  nextState({
    kind: "download-progress",
    enabled,
    progress: Math.max(0, Math.min(100, Math.round(progress.percent))),
    version: availableUpdate?.version,
    transferredBytes: progress.transferred,
    totalBytes: progress.total,
    releaseNotes: availableUpdate?.releaseNotes,
  });
}

function handleUpdateDownloaded(event: UpdateDownloadedEvent): void {
  clearDownloadWatchdog();
  // electron-updater 的 UpdateDownloadedEvent 直接 extends UpdateInfo，不带 info 包装。
  const releaseNotes = buildReleaseNotesPayload(event);
  availableUpdate = { version: event.version, releaseNotes };
  downloadingVersion = null;
  downloadCancellationToken = null;
  nextState({
    kind: "update-downloaded",
    enabled,
    version: event.version,
    releaseNotes,
  });
}

/**
 * 取消下载的统一收口：清空下载态并回到 update-available。
 *
 * 为什么不能只依赖 electron-updater 的 error 事件：它对 CancellationError
 * 明确不发 error（只发 update-cancelled），旧实现因此把状态永久留在
 * download-progress，取消按钮第二次点击变成对已取消 token 的 no-op。
 * 同步取消、downloadUpdate 的取消 rejection、迟到的取消 error 都走这里，
 * 用 state.kind 守卫保证幂等。
 */
function settleCancelledDownload(): void {
  if (state.kind !== "download-progress") return;
  clearDownloadWatchdog();
  downloadingVersion = null;
  downloadCancellationToken = null;
  downloadFallback.reset();
  if (availableUpdate && quitAndInstallState === "idle") {
    nextState({
      kind: "update-available",
      enabled,
      version: availableUpdate.version,
      releaseNotes: availableUpdate.releaseNotes,
    });
  }
}

/**
 * 统一处理更新器错误。
 * @returns true 表示已安排降级重试（调用方不得把本次失败当作最终结果）；
 *          false 表示本次失败已终局，调用方应记录失败原因。
 */
function handleUpdaterError(error: Error): boolean {
  if (isCancellationError(error)) {
    logger.info("[auto-update] download cancelled by user");
    settleCancelledDownload();
    // 用户主动取消不算失败，但也不是「降级重试」，交回调用方按终局处理。
    return false;
  }
  releaseUpdateTargetLockForFailure();

  // 失败且尚有下一级可退时，自动降级重试：
  //   mirror（镜像）→ direct（github 原站）→ manual（交给用户手动下载）。
  //
  // 触发面覆盖「检查」与「下载」两个阶段：镜像不只影响安装包，latest.yml 同样要经它取。
  // 实测 ghfast.top 声明 ALPN=h2 但 h2 连接会被关闭（curl 走 h1 才通），Chromium 优先选 h2
  // 就在检查阶段直接 ERR_CONNECTION_CLOSED——若只在 download-progress 降级，用户会看到
  // 「检查更新失败」而永远退不到直连。
  //
  // 去重：electron-updater 对同一次失败会同时发 error 事件并让 checkForUpdates reject，
  // 两条路径都会进本函数。若不去重，一次失败会连降两级直接跳到 manual。
  const errorFingerprint = `${state.kind}:${error.message}`;
  const isDuplicate = lastHandledUpdateError === errorFingerprint;
  lastHandledUpdateError = errorFingerprint;
  const inUpdateFlow =
    (state.kind === "download-progress" || state.kind === "checking") &&
    downloadFallback.currentAttemptKey !== null &&
    !isDuplicate;
  logger.info(
    `[auto-update] error routing: state=${state.kind} route=${downloadFallback.currentRoute} attempt=${downloadFallback.currentAttemptKey ?? "none"} succeeded=${downloadFallback.hasSucceeded} inFlow=${inUpdateFlow} dup=${isDuplicate} message=${error.message}`,
  );
  if (inUpdateFlow && !downloadFallback.hasSucceeded) {
    const failedRoute = downloadFallback.currentRoute;
    const failedStage = state.kind === "checking" ? "check" : "download";
    const nextRoute = downloadFallback.advance();
    if (nextRoute !== "manual") {
      logger.warn(
        `[auto-update] ${failedStage} failed on ${failedRoute} (${error.message}); retry via ${nextRoute}`,
      );
      // 按失败阶段重试：检查失败要重新 checkForUpdates（否则停在 idle 再也不动），
      // 下载失败则重发 downloadUpdate。
      if (failedStage === "check") {
        downloadFallback.resetAttemptKey("check");
        // 不在这里自启 runCheck：调用方（runCheck 的循环）会接着重试，
        // 自启会与循环形成两条并发检查，且 await 等不到结果。
        checkRetryInFlight = true;
        return true;
      }
      if (availableUpdate) {
        clearDownloadWatchdog();
        downloadAttemptId += 1;
        const attemptId = downloadAttemptId;
        downloadingVersion = availableUpdate.version;
        downloadCancellationToken = new CancellationToken();
        resetDownloadWatchdog();
        // 换路线后必须先把代理切到新阶段，再发请求；
        // 否则重试仍会用旧代理，在同一条不可达的路径上再失败一次。
        void (async () => {
          await syncUpdateSessionProxy(downloadFallback.currentRoute);
          try {
            await updater?.downloadUpdate(downloadCancellationToken);
          } catch (retryError) {
            if (attemptId !== downloadAttemptId) return;
            if (isCancellationError(retryError)) {
              // 取消同样不发 error 事件，重试下载的取消 rejection 也要走统一收口。
              settleCancelledDownload();
            } else {
              logger.warn(`[auto-update] retry downloadUpdate rejected: ${String(retryError)}`);
            }
          }
        })();
        return true;
      }
    }
    // 降级到 manual：保留 update-available 语义并标记需要手动下载。
    if (nextRoute === "manual" && availableUpdate) {
      logger.warn(
        `[auto-update] download failed on ${failedRoute} (${error.message}); manual download required`,
      );
      clearDownloadWatchdog();
      downloadingVersion = null;
      downloadCancellationToken = null;
      if (quitAndInstallState === "idle") {
        nextState({
          kind: "update-available",
          enabled,
          version: availableUpdate.version,
          releaseNotes: availableUpdate.releaseNotes,
          manualDownloadRequired: true,
          manualDownloadUrl: buildManualDownloadUrl(feedOwner, feedRepo, availableUpdate.version),
        });
      }
      // 降级到 manual 不是「无法反馈的失败」：状态已变成 update-available
      // 并带 manualDownloadRequired，手动检查会命中该状态并弹出「发现新版本」。
      return true;
    }
  }

  logger.warn(`[auto-update] updater error: ${error.message}`);
  if (quitAndInstallState === "idle") {
    clearDownloadWatchdog();
    downloadingVersion = null;
    downloadCancellationToken = null;
    // 同一个失败的第二条路径（dup）不得 reset：它会把刚降级好的路线打回 mirror，
    // 导致降级重试仍在镜像上跑（实测 route 变回 mirror 的直接原因）。
    // 只有「本次失败已终局、不再重试」时才清回起始态，供下一次检查重新从镜像起步。
    if (!isDuplicate) {
      downloadFallback.reset();
    }
    nextState({ kind: "idle", enabled });
  }
  // 走到这里说明没有下一级可退、也没有可呈现的 update-available，
  // 是用户点了按钮却看不到任何结果的唯一成因，必须回报给调用方。
  return false;
}

// 检查超时（CHECK_TIMEOUT_MS / 测试覆盖 / withCheckTimeout）已抽到 ./checkTimeout.ts。

async function runCheck(reason: "startup" | "manual"): Promise<void> {
  if (!updater || !enabled) return;
  if (quitAndInstallState !== "idle") {
    logger.info(`[auto-update] skip ${reason} check: install target locked`);
    return;
  }
  // 下载/就绪期间不重复检查，避免迟到结果把下载中/已下载状态打回。
  if (state.kind === "download-progress" || state.kind === "update-downloaded") {
    logger.info(`[auto-update] skip ${reason} check: state=${state.kind}`);
    return;
  }
  await readPreferences();
  applyFeed();
  // 一次全新的检查（非降级重试）开始前清空上一轮的失败记录，
  // 否则上次失败原因会残留，让本次成功的检查被误判为失败。
  if (!checkRetryInFlight) {
    lastCheckFailure = null;
  }
  // 检查阶段也要从镜像起步并允许降级：latest.yml 走同一个 session，
  // 镜像的 h2 问题会先在这里炸，而不是等到下载。
  //
  // 降级重试会再次进入本函数。此时不能把路线重置回 mirror（会死循环），
  // 所以只在「还没有任何在途尝试」时才从镜像起步；否则沿用现有路线。
  if (downloadFallback.currentAttemptKey === null && !checkRetryInFlight) {
    downloadFallback.beginAttempt("check");
    logger.info(`[auto-update] check starts fresh, route=${downloadFallback.currentRoute}`);
  } else {
    downloadFallback.resetAttemptKey("check");
    logger.info(
      `[auto-update] check retry continues, route=${downloadFallback.currentRoute} retry=${checkRetryInFlight}`,
    );
  }
  // 代理必须与当前阶段匹配才发起请求：镜像走直连、直连阶段走系统代理。
  // 放在这里（而不是请求回调里）才能保证 setProxy 先完成、请求后发出。
  //
  // 用循环而不是「catch 里再 void runCheck()」承载降级：
  // 手动「检查更新」必须等到整条 mirror→direct→manual 链走完才能给出结果。
  // 若降级是脱离本调用栈的浮动 promise，await 会在第一次失败就返回，
  // 状态还是 idle —— 又被误判成「已是最新」（这正是本缺陷的直接成因）。
  // 循环天然保证调用方 await 到最终结论。
  for (;;) {
    await syncUpdateSessionProxy(downloadFallback.currentRoute);
    nextState({ kind: "checking", enabled });
    try {
      await withCheckTimeout(updater.checkForUpdates(), resolveCheckTimeoutMs());
      // electron-updater 在 promise 收口前已发 update-available/not-available 事件；
      // 若事件缺失（异常 provider 行为）这里兜底回 idle，不悬挂 checking。
      checkRetryInFlight = false;
      lastHandledUpdateError = null;
      lastCheckFailure = null;
      if (state.kind === "checking") {
        nextState({ kind: "idle", enabled });
      }
      return;
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      logger.info(`[auto-update] ${reason} check failed on route=${downloadFallback.currentRoute}: ${failure.message}`);
      const retryScheduled = handleUpdaterError(failure);
      if (!checkRetryInFlight) {
        checkRetryInFlight = false;
      }
      if (retryScheduled) {
        // 降级重试同样可能以「同一次失败的第二条路径」命中 dup 去重：
        // 这种情况下 handleUpdaterError 因 inFlow=false 不会推进路线，
        // 若继续循环就会在同一个路线上空转。只有路线真的变了才继续。
        if (state.kind === "checking") {
          nextState({ kind: "idle", enabled });
        }
        logger.info(
          `[auto-update] ${reason} check retrying on route=${downloadFallback.currentRoute}`,
        );
        continue;
      }
      // 没有下一级可退：记录最终失败原因，供手动检查返回 error 而不是 up-to-date。
      lastCheckFailure = failure.message;
      if (state.kind === "checking") {
        nextState({ kind: "idle", enabled });
      }
      return;
    }
  }
}

// ---------------------------------------------------------------------------
// 对外命令
// ---------------------------------------------------------------------------

/** 初始化更新服务并调度启动静默检查；仅打包态启用。 */
export function initAutoUpdateService(options: InitAutoUpdateServiceOptions): void {
  settingService = options.settingService;
  broadcastState = options.broadcastState;
  onBeforeQuitAndInstall = options.onBeforeQuitAndInstall;
  enabled = options.isPackaged ?? isElectronAppPackaged();
  currentVersion = options.currentVersion ?? app.getVersion();
  quitAndInstallState = "idle";
  availableUpdate = null;
  downloadingVersion = null;
  downloadCancellationToken = null;
  // 重新初始化必须清空「本次检查」的瞬时状态，否则上一个更新器/上一轮检查的
  // 降级标记与错误指纹会残留：checkRetryInFlight=true 会让新一轮检查被当成
  // 降级重试（沿用旧路线且跳过失败记录），dup 命中去重后连错误路由都不走，
  // 手动检查最终落回 up-to-date —— 正是「检查失败却报已是最新」的另一条路径。
  checkRetryInFlight = false;
  lastHandledUpdateError = null;
  lastCheckFailure = null;
  clearDownloadWatchdog();
  downloadAttemptId = 0;
  downloadFallback.reset();

  if (!enabled) {
    // 开发态更新器不初始化：无静默检查、无入口（spec 产品规则 2）。
    updater = null;
    nextState({ kind: "idle", enabled: false });
    return;
  }

  // 生产缺省注入 electron-updater 单例（bugfix：此前 options.updater 缺省时误走禁用分支，
  // 打包态更新器从未激活；只有测试显式注入假更新器才能工作）。
  updater = options.updater ?? resolveBundledAutoUpdater();
  updater.autoDownload = false; // 下载由命令显式驱动，跳过版本/静默模式依赖该裁决点
  updater.allowDowngrade = false;
  patchSingleRangeDifferential(updater);
  void readPreferences()
    .then((preferences) => {
      // 静默增量语义：自动模式下下载完成后随应用退出静默安装（NSIS install(true,false)，
      // 不拉起应用），用户下次启动即新版本（spec 产品规则 7）。
      if (updater) updater.autoInstallOnAppQuit = preferences.autoDownloadAndInstallUpdates;
    })
    .catch((error: unknown) => {
      // 浮动 promise 必须收口，否则污染 unhandledRejection 通道掩盖真实启动错误。
      logger.warn("[auto-update] read preferences failed", error);
    });

  updater.on("checking-for-update", () => {
    if (quitAndInstallState === "idle" && state.kind !== "download-progress" && state.kind !== "update-downloaded") {
      nextState({ kind: "checking", enabled });
    }
  });
  updater.on("update-available", handleUpdateAvailable);
  updater.on("update-not-available", () => {
    if (quitAndInstallState === "idle" && state.kind !== "download-progress" && state.kind !== "update-downloaded") {
      availableUpdate = null;
      nextState({ kind: "idle", enabled });
    }
  });
  updater.on("download-progress", handleDownloadProgress);
  updater.on("update-downloaded", handleUpdateDownloaded);
  updater.on("error", (error: Error) => {
    // 检查阶段的错误必须交给 runCheck 的 catch 统一处理。
    //
    // electron-updater 对同一次检查失败会先发 error 事件、再让 checkForUpdates reject。
    // 若这里也调用 handleUpdaterError，事件会先把路线推进到 direct 并置 checkRetryInFlight，
    // 随后 catch 因「同一次失败」命中去重（dup=true）而不再安排重试，循环直接退出——
    // 结果就是 mirror 失败后永远退不到 direct（0.2.9 实测：gh-proxy.org 的
    // releases/latest 返回 HTML，检查失败且没有直连重试）。
    if (state.kind === "checking") {
      logger.info(`[auto-update] updater error during check (deferred to runCheck): ${error.message}`);
      return;
    }
    handleUpdaterError(error);
  });

  nextState({ kind: "idle", enabled });
  const delayMs = options.silentCheckDelayMs ?? 10_000;
  silentCheckTimer = setTimeout(() => {
    silentCheckTimer = null;
    void runCheck("startup");
  }, delayMs);
}

/** 释放启动检查定时器（应用退出路径调用）。 */
export function disposeAutoUpdateService(): void {
  if (silentCheckTimer) {
    clearTimeout(silentCheckTimer);
    silentCheckTimer = null;
  }
}

export function getUpdateState(): UpdateStatePayload {
  return state;
}

/** 手动「检查更新」：已有可观察状态直接短路，否则发起一次真实检查并映射结果。 */
export async function checkForUpdateManually(): Promise<UpdateCheckResultPayload> {
  if (!enabled) {
    return { kind: "dev-skipped" };
  }
  const shortcut = deriveManualCheckResultFromState(state);
  if (shortcut) {
    return shortcut;
  }
  if (quitAndInstallState !== "idle") {
    return { kind: "error", message: "update install in progress" };
  }
  // 更新器未初始化时 runCheck 会直接返回、state 停在 idle，若不加这道守卫
  // 会把「根本没有检查」报成「已是最新」，同类误报必须堵在源头。
  if (!updater) {
    return { kind: "error", message: "update service is not initialized" };
  }
  await runCheck("manual");
  switch (state.kind) {
    case "update-available":
      // 自动下载已启动但电进度事件还没到的空窗（对齐上游行为，2026-11-23）。
      //
      // 时序：handleUpdateAvailable 广播 update-available 后，自动模式下会立刻
      // 调 downloadAvailableUpdate("auto")。它同步设置 downloadingVersion 并发起请求，
      // 但**不改 state**——真正的 download-progress 要等 electron-updater 首个事件。
      // 于是 runCheck 在这里返回时 state 仍是 update-available。
      //
      // 若此时报 available（「发现新版本」），用户会以为需要自己动手，但系统其实
      // 正在后台下载；而静默模式下入口又不可见，就形成「发现新版本了，然后呢？」。
      // 上游在自动分支里只发下载请求、不发 available 结果，正是为了避开这句话。
      // 这里按同一语义返回 downloading，让提示与实际行为一致。
      return downloadingVersion
        ? { kind: "downloading", version: downloadingVersion }
        : { kind: "available", version: state.version };
    case "download-progress":
      return {
        kind: "already-downloading",
        version: state.version ?? "",
        progress: `${state.progress}%`,
      };
    case "update-downloaded":
      return { kind: "ready", version: state.version };
    case "idle":
      // idle 有两种来源：确实没有新版本，或本次检查以失败收口（runCheck 的 catch
      // 会把 state 归位到 idle）。必须用失败记录区分，否则网络异常会被误报成
      // 「已是最新」——用户点了按钮看不到任何失败提示（spec 产品规则 6）。
      return lastCheckFailure
        ? { kind: "error", message: lastCheckFailure }
        : { kind: "up-to-date", currentVersion };
    default:
      return { kind: "error", message: `unexpected update state: ${state.kind}` };
  }
}

/** 下载当前已发现的更新；幂等（下载中/已下载直接返回）。 */
export function downloadAvailableUpdate(reason = "renderer"): void {
  if (!updater || !enabled) return;
  if (state.kind === "download-progress" || state.kind === "update-downloaded") return;
  if (state.kind !== "update-available") {
    logger.warn(`[auto-update] ignore download request (${reason}): state=${state.kind}`);
    return;
  }
  if (quitAndInstallState !== "idle") return;
  downloadingVersion = state.version;
  downloadCancellationToken = new CancellationToken();
  // 检查阶段若已降级（镜像取 latest.yml 失败），下载要沿用该路线，
  // 否则会把路线重置回 mirror、在同一处再失败一次。只有「还在 mirror 起步态」
  // 或用户显式重试时才重置。
  if (downloadFallback.currentRoute === "mirror") {
    downloadFallback.beginAttempt(state.version);
  } else {
    downloadFallback.resetAttemptKey(state.version);
  }
  clearDownloadWatchdog();
  downloadAttemptId += 1;
  const attemptId = downloadAttemptId;
  resetDownloadWatchdog();
  logger.info(`[auto-update] download started (${reason}) version=${state.version} route=${downloadFallback.currentRoute}`);
  void updater.downloadUpdate(downloadCancellationToken).catch((error: unknown) => {
    // 慢速降级会 cancel 旧 token 并立即发起新下载；旧 rejection 必须忽略，
    // 否则会把新下载的路线/状态打回。
    if (attemptId !== downloadAttemptId) return;
    // 真实失败由 error 事件统一收口；这里只防空拒绝未处理。
    if (isCancellationError(error)) {
      // 修复：electron-updater 对取消不发 error 事件，取消收口不能只依赖事件。
      // 同步取消已回退状态；这里兜底「取消来自 updater 内部」的 rejection。
      settleCancelledDownload();
      return;
    }
    logger.warn(`[auto-update] downloadUpdate rejected: ${String(error)}`);
  });
}

/** 取消正在下载的更新；状态回到 update-available。 */
export function cancelUpdateDownload(): void {
  if (!downloadCancellationToken || state.kind !== "download-progress") return;
  logger.info("[auto-update] cancel download requested");
  downloadCancellationToken.cancel();
  clearDownloadWatchdog();
  // 修复：electron-updater 对 CancellationError 不发 error 事件（只发 update-cancelled），
  // 若等事件收口，state 会永久停在 download-progress，取消按钮第二次点击变成 no-op。
  // 这里在取消命令内同步回退到 update-available，保留同一份版本与 release notes 供重试。
  settleCancelledDownload();
}

/** 跳过版本：落盘 stable 通道记录，撤下入口与进行中的下载。 */
export async function skipAvailableUpdateVersion(version: string): Promise<void> {
  if (!settingService) return;
  const trimmed = version.trim();
  if (!trimmed) return;
  if (state.kind === "download-progress") {
    cancelUpdateDownload();
  }
  const settings = await settingService.get();
  await settingService.update({
    skippedElectronUpdateVersions: {
      ...settings.skippedElectronUpdateVersions,
      [SKIP_VERSION_CHANNEL]: trimmed,
    },
  });
  logger.info(`[auto-update] skipped version persisted: ${trimmed}`);
  availableUpdate = null;
  downloadingVersion = null;
  if (quitAndInstallState === "idle") {
    nextState({ kind: "idle", enabled });
  }
}

/**
 * 退出并安装已下载的更新。
 * 顺序（spec 事件顺序）：锁安装目标 → 退出准备（稳定性标记 + 退出屏障 + win32 资源锁清理）
 * → autoUpdater.quitAndInstall()。退出准备失败不得启动安装器。
 */
export async function quitAndInstallUpdate(): Promise<void> {
  if (!updater) {
    throw new Error("update service is not initialized");
  }
  if (state.kind !== "update-downloaded") {
    throw new Error(`update is not ready to install: state=${state.kind}`);
  }
  if (quitAndInstallState !== "idle") {
    logger.warn(`[auto-update] ignore quitAndInstall request: stage=${quitAndInstallState}`);
    return;
  }
  quitAndInstallState = "preparing";
  logger.info("[auto-update] user requested quit and install");
  try {
    await onBeforeQuitAndInstall?.();
  } catch (error) {
    // 退出准备是释放 host/agent 与随包资源文件锁的硬前置条件；失败后不得启动安装器，
    // 否则 Windows 可能在资源仍被占用时覆盖安装目录，形成半更新。
    quitAndInstallState = "idle";
    logger.warn(`[auto-update] prepare quit and install failed: ${String(error)}`);
    throw error instanceof Error ? error : new Error(String(error));
  }
  quitAndInstallState = "installing";
  try {
    updater.quitAndInstall();
    // 成功交接后保留 installing 标记直到进程退出，避免退出监听器重入安装。
  } catch (error) {
    quitAndInstallState = "idle";
    logger.warn(`[auto-update] quit and install failed: ${String(error)}`);
    throw error instanceof Error ? error : new Error(String(error));
  }
}

export async function getAutoUpdatePreferences(): Promise<AutoUpdatePreferences> {
  const preferences = await readPreferences();
  return {
    autoDownloadAndInstallUpdates: preferences.autoDownloadAndInstallUpdates,
    skippedUpdateVersion: preferences.skippedVersion,
  };
}

export async function setAutoDownloadAndInstallUpdates(enabled: boolean): Promise<void> {
  if (!settingService) return;
  await settingService.update({ autoDownloadAndInstallUpdates: enabled });
  autoUpdateMode = enabled;
  if (updater) updater.autoInstallOnAppQuit = enabled;
  logger.info(`[auto-update] auto update mode ${enabled ? "enabled" : "disabled"}`);
  if (enabled && state.kind === "update-available") {
    // 用户开启自动更新时期望当前版本立即进入静默流程；是否下载、缓存命中与状态广播仍由本服务裁决。
    downloadAvailableUpdate("auto-preference");
  }
}
