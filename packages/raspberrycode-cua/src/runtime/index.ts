/**
 * Computer Use 运行时入口。
 *
 * 这是 `createComputerUseRuntime` 的真实实现，替换原先的 fail-closed 占位。
 *
 * 职责边界（spec §4.2）：
 * - 本模块只做「请求编排 + 收据构造」，不碰系统调用
 * - 系统调用全部经 Helper 进程（`helper-client.ts`）
 * - 派发策略选择在本模块（P2 起只实现一级，后续补二级）
 *
 * 模型可见面与上游完全一致（spec §2 决策五）：14 个工具名不变，
 * 因此 skill 文档与 broker 链路无需改动。
 */

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { randomUUID } from "node:crypto";
import { CuaHelperClient, HelperUnavailableError } from "./helper-client.ts";
import {
  DISPATCH_ERROR_CODES,
  buildErrorResult,
  buildTextResult,
  classifyError,
  type DispatchErrorCode,
} from "./receipts.ts";
import { MUTATING_METHODS, SDK_METHODS, type DispatchPolicy } from "./sdk-contract.ts";
import { handleIsolatedDesktop, handleSessions, handleWindowOffscreen } from "./session-diagnostics.ts";
import { acquireHelper, releaseHelper } from "./helper-registry.ts";
import { rememberStateWindow, windowKeyOfState, windowLanes } from "./window-lanes.ts";
import {
  MAX_STEPS_PER_TURN,
  clearSession,
  isStopped,
  recordStep,
  requestStop,
} from "./control-session.ts";
import {
  clearSessionAuthorizations,
  getTaskAuthorization,
  grantTaskAuthorization,
} from "./task-authorization.ts";
import {
  acquireController,
  controllerStatus,
  releaseController,
  takeoverController,
} from "./controller-lease.ts";
import { writePreviewFrame } from "./preview-frame.ts";
import {
  TOOL_NAMES,
  handleActInternal,
  handleDrag,
  handleGetAppState,
  handleKey,
  handleLaunchApp,
  handleLeftClick,
  handleListWindows,
  handlePaste,
  handlePerformAction,
  handleRequestAccess,
  handleRestoreWindow,
  handleScroll,
  handleSelectText,
  handleSetValue,
  handleStopComputerControl,
  handleType,
} from "./handlers.ts";

export interface ComputerUseRuntimeContext {
  sessionId: string;
  runtimeScope: "main" | "subagent";
  workspaceKey: string;
  workspacePath?: string;
  workspaceIdentity?: string;
  remoteSessionId?: string;
  turnId?: string;
  clientMode?: "web-remote-replayable" | "desktop-continuous";
  deliveryKind?: "web-remote-replayable" | "desktop-continuous";
  trace?: Record<string, unknown>;
  /**
   * 本次任务的干扰预算（spec §3.2）。
   *
   * **由宿主从用户设置注入，不是模型参数。** 这个字段刻意不暴露在工具 schema 里：
   * 一旦模型能自己写，`quiet` 档就等于不存在——模型遇到障碍时会「顺手」提权，
   * 而用户根本不知道发生了什么。
   *
   * 未提供时按 `balanced`（默认档，不越过「不抢键鼠」的硬底线）。
   */
  interferenceBudget?: "quiet" | "balanced" | "unrestricted";
  /**
   * 用户是否已在设置里显式开启「允许物理注入（抢键鼠）」。
   *
   * 三级路径需要**同时**满足：预算为 `unrestricted` 且本字段为 true。
   * 两个条件缺一不可——预算表达「这次任务可以打扰我」，授权表达
   * 「我接受这个产品抢我的鼠标」。
   */
  allowPhysicalInjection?: boolean;
  /**
   * 用户是否允许激活后台窗口。
   *
   * 前台应用不受影响；只有后台应用需要 UIA 语义动作把它切到前台时，
   * 才检查本项。未提供时按环境默认值处理，默认 false。
   */
  allowWindowActivation?: boolean;
  /**
   * 用户是否允许窗口恢复（`restore_window` 的 restore 阶段）。
   *
   * 与 `allowPhysicalInjection` 分开：恢复窗口会激活窗口，但不抢键鼠。
   * 未提供时按环境默认值处理，默认 false。
   */
  allowWindowRestore?: boolean;
  /**
   * 是否使用独立桌面（Beta）。
   *
   * 由宿主从用户设置注入，不是模型参数。开启后 runtime 使用第二个 Helper，
   * 该 Helper 创建并切换到隐藏桌面；只支持通过 `launch_app` 新启动的应用。
   */
  isolatedDesktop?: boolean;
}

export interface ComputerUseRuntimeExecuteInput {
  toolName: string;
  arguments?: unknown;
  context: ComputerUseRuntimeContext;
  signal?: AbortSignal;
}

export interface ComputerUseRuntime {
  execute(input: ComputerUseRuntimeExecuteInput): Promise<CallToolResult>;
  closeSession(context: ComputerUseRuntimeContext): Promise<void>;
  dispose(): Promise<void>;
}

/**
 * 创建运行时的选项。
 *
 * 这是**公共契约**，与 `index.d.ts` 保持一致（由 `contract-check.ts` 在编译期校验）。
 * 测试注入等内部用途的字段放在 `InternalRuntimeOptions` 里，不进这个接口——
 * 公共契约里出现「生产不传」的字段会误导消费方，也让契约检查失去意义。
 */
export interface ComputerUseRuntimeOptions {
  brokerSocketPath?: string;
  refreshMarkerPath?: string;
  ensureBrokerAvailable?: () => Promise<void>;
  env?: Record<string, string | undefined>;
  /**
   * 宿主确认端口。
   *
   * 高风险动作（删除、安装、支付、CAPTCHA、上传等）在模型声明
   * `requires_confirmation` 或 `risk` 时调用。返回 false 表示用户拒绝。
   * 未注入时 runtime 返回 `confirmation_required` + 单次 `confirmation_id`，
   * 由模型向用户确认后带 id 重试。
   */
  requestConfirmation?: (request: {
    tool: string;
    action: string;
    summary: string;
  }) => Promise<boolean>;
}

/** 内部选项：公共契约 + 测试注入。 */
interface InternalRuntimeOptions extends ComputerUseRuntimeOptions {
  /** 测试注入。生产不传。 */
  helperFactory?: () => CuaHelperClient;
  /**
   * 经 creator 启动 host，而不是直接 spawn Helper。
   *
   * 默认关闭。开启后由 creator 作为父进程维持 host 存活，
   * host 崩溃可重启而会话不丢。代价是多一层进程与一次 stdout 转发。
   *
   * 之所以没放进公共契约：creator 目前只验证了**同会话**路径。
   * 跨会话的地址回报未实现，放进公共选项会让人以为那条路可用。
   */
  useCreator?: boolean;
  /** creator 入口脚本。`useCreator` 为真时必需。 */
  creatorPath?: string;
  /** 期望 host 落在的会话。省略表示当前会话。 */
  targetSessionId?: number;
}

/** 本构建支持的平台。其余平台明确拒绝，不静默降级。 */
const SUPPORTED_PLATFORM = "win32";

/**
 * 预算与授权可由部署环境给出的默认值。
 *
 * 为什么需要这层：`interferenceBudget` / `allowPhysicalInjection` 的**唯一**
 * 目的是让「用户允许这次任务多打扰我」这个决策不能被模型自己改。但宿主
 * （node_repl 的 cua-broker）在组装 request context 时并不带这两个字段，
 * 于是它们恒为默认值 `balanced` + 未授权 —— 结果是 `type` / `key` / `paste` /
 * `left_click_drag` 这四个方法对真实用户**永久不可用**，模型只会被告知
 * 「请在设置中开启」，而设置里根本没有这个开关。
 *
 * 用环境变量而不是把默认值放宽的原因：环境变量由启动进程的人（用户）或
 * 宿主（读用户设置后注入）控制，**模型无法通过工具参数修改**，
 * 安全边界不受影响。把默认值直接改成 `unrestricted` 才是真正的越界。
 *
 * 优先级：请求 context（宿主按会话注入）> 环境变量（用户/宿主配置）> 内置默认。
 */
const BUDGET_ENV = "RASPBERRYCODE_CUA_INTERFERENCE_BUDGET";
const ALLOW_PHYSICAL_ENV = "RASPBERRYCODE_CUA_ALLOW_PHYSICAL_INJECTION";
const ALLOW_WINDOW_ACTIVATION_ENV = "RASPBERRYCODE_CUA_ALLOW_WINDOW_ACTIVATION";
const ALLOW_WINDOW_RESTORE_ENV = "RASPBERRYCODE_CUA_ALLOW_WINDOW_RESTORE";
const ISOLATED_DESKTOP_ENV = "RASPBERRYCODE_CUA_ISOLATED_DESKTOP";

/** 解析环境里的预算默认值。非法取值一律忽略并按内置默认处理。 */
function budgetFromEnv(env: Record<string, string | undefined>): DispatchPolicy["budget"] | undefined {
  const raw = env[BUDGET_ENV]?.trim().toLowerCase();
  if (raw === "quiet" || raw === "balanced" || raw === "unrestricted") return raw;
  return undefined;
}

/** 解析环境里的物理注入授权默认值。只认显式的肯定写法。 */
function allowPhysicalFromEnv(
  env: Record<string, string | undefined>,
  key = ALLOW_PHYSICAL_ENV,
): boolean | undefined {
  const raw = env[key]?.trim().toLowerCase();
  if (raw === "1" || raw === "true" || raw === "yes" || raw === "on") return true;
  if (raw === "0" || raw === "false" || raw === "no" || raw === "off") return false;
  return undefined;
}

/** 会话上下文 → 预算 + 授权。 */
function resolveBudget(
  context: ComputerUseRuntimeContext,
  envDefaults: DispatchPolicy,
): DispatchPolicy {
  const raw = context.interferenceBudget;
  // 三个档位都必须被接受。此前这里只认 "quiet" | "unrestricted"，
  // 于是 context 显式传 "balanced" 会落到 `undefined` 并**回落到环境变量**——
  // 而环境变量可能是 unrestricted。结果是「调用方想收紧，实际却放宽了」，
  // 方向正好相反且没有任何提示。
  // 公开类型（index.d.ts）本来就声明了三档，实现必须与之一致。
  const fromContext =
    raw === "quiet" || raw === "balanced" || raw === "unrestricted" ? raw : undefined;
  const budget = fromContext ?? envDefaults.budget;
  // 三级需要预算与授权同时满足。注意：预算为 unrestricted 但未授权时，
  // 派发层仍然会把三级排除在候选之外——这里只负责把事实传下去。
  const allowPhysicalInjection =
    typeof context.allowPhysicalInjection === "boolean"
      ? context.allowPhysicalInjection
      : envDefaults.allowPhysicalInjection;
  const allowWindowActivation =
    typeof context.allowWindowActivation === "boolean"
      ? context.allowWindowActivation
      : envDefaults.allowWindowActivation;
  const allowWindowRestore =
    typeof context.allowWindowRestore === "boolean"
      ? context.allowWindowRestore
      : envDefaults.allowWindowRestore;

  // 按任务授权只能放宽，不能收紧：用户刚在弹窗里点了「允许」，
  // 不能被一个更保守的默认值覆盖。
  const taskAuth = getTaskAuthorization(context.sessionId, context.turnId);
  const grantedPhysical = taskAuth?.physicalInjection === true;
  const grantedRestore = taskAuth?.windowRestore === true;
  const grantedActivation = taskAuth?.windowActivation === true;

  return {
    budget: grantedPhysical || grantedRestore ? "unrestricted" : budget,
    allowPhysicalInjection: allowPhysicalInjection || grantedPhysical,
    allowWindowActivation: allowWindowActivation || grantedActivation,
    allowWindowRestore: allowWindowRestore || grantedRestore,
  };
}

/**
 * 创建运行时。
 *
 * 注意：Helper 是懒启动的（spec §7.3）。创建 runtime 实例本身不拉起进程，
 * 因此对「只是加载模块」的场景零开销，冷启动成本只在实际首次调用时支付。
 */
export function createComputerUseRuntime(
  options: InternalRuntimeOptions = {},
): ComputerUseRuntime {
  let helper: CuaHelperClient | undefined;
  /** 当前 Helper 是否运行在隐藏桌面上。 */
  let helperIsolated = false;
  /** 是否已向注册表登记引用（决定 dispose 时要不要归还）。 */
  let helperAcquired = false;
  let disposed = false;
  /** 熔断标记（spec §7.2 硬规则三）：置位后本实例不再尝试。 */
  let tripped = false;

  const env = options.env ?? process.env;

  /**
   * 环境给出的预算默认值（解析一次即可）。
   *
   * 解析失败（拼错、空值）时不报错而是回落到内置默认：
   * 拼错一个环境变量名不该让整个电脑控制不可用，
   * 但也不能静默当成 `unrestricted` —— 那等于把安全边界交给一个 typo。
   */
  const envBudget: DispatchPolicy = {
    budget: budgetFromEnv(env) ?? "quiet",
    allowPhysicalInjection: allowPhysicalFromEnv(env) ?? false,
    allowWindowActivation: allowPhysicalFromEnv(env, ALLOW_WINDOW_ACTIVATION_ENV) ?? false,
    allowWindowRestore: allowPhysicalFromEnv(env, ALLOW_WINDOW_RESTORE_ENV) ?? false,
  };
  const envIsolatedDesktop = allowPhysicalFromEnv(env, ISOLATED_DESKTOP_ENV) ?? false;

  /**
   * 取（必要时创建）Helper 客户端。
   *
   * Helper 入口路径从环境变量解析：生产由 desktop 打包指向 resources/agent 下的
   * 构建产物；开发态指向仓库内的 dist。两者都不存在时明确报错，
   * 而不是让 spawn 抛一个含糊的 ENOENT。
   *
   * 走 `helper-registry` 而不是每次 new：同进程内多个 runtime 共享同一个 Helper。
   * 否则模型在 A 实例观察拿到 `s-1`、动作发到 B 实例就会报 `state_invalidated`，
   * 用户看到的是「刚观察完就说失效」。详见 helper-registry 的注释。
   */
  /** 注册表共享键：入口 + creator 模式 + 是否隔离桌面。 */
  const helperKey = (entryPath: string, isolated: boolean): string => {
    const base = options.useCreator ? `${entryPath}#creator` : entryPath;
    return isolated ? `${base}#isolated` : base;
  };

  const ensureHelper = (context: ComputerUseRuntimeContext): CuaHelperClient => {
    if (tripped) {
      throw new HelperUnavailableError("helper 已熔断，需要重建 runtime");
    }
    const isolated = context.isolatedDesktop ?? envIsolatedDesktop;
    if (helper && helperIsolated === isolated) return helper;

    // 模式切换：归还旧 Helper，按新模式重建。
    // 普通 Helper 与隔离 Helper 的 UIA 桌面不同，不能复用同一个客户端。
    if (helper) {
      if (helperAcquired && !options.helperFactory) {
        const entryPath = resolveHelperEntry(env);
        if (entryPath) {
          releaseHelper(helperKey(entryPath, helperIsolated), process.execPath);
        }
      } else if (options.helperFactory) {
        void helper.stop().catch(() => undefined);
      }
      helper = undefined;
      helperAcquired = false;
    }

    // 测试注入的工厂不参与共享：它可能是刻意构造的假实现，
    // 跨测试共享会串状态。
    if (options.helperFactory) {
      helper = options.helperFactory();
      helperIsolated = isolated;
      return helper;
    }

    const entryPath = resolveHelperEntry(env);
    if (!entryPath) {
      tripped = true;
      throw new HelperUnavailableError(
        "找不到 CUA Helper 入口（检查 RASPBERRYCODE_CUA_HELPER_ENTRY 或安装完整性）",
      );
    }

    const command = process.execPath;
    // 注册表的共享键要区分「直连 / 经 creator / 隔离桌面」：
    // 三者的父进程或 UIA 桌面不同，混用会让后申请的实例拿到错误的客户端。
    const sharedKeyPath = helperKey(entryPath, isolated);
    helper = acquireHelper(sharedKeyPath, command, () =>
      new CuaHelperClient({
        entryPath,
        command,
        commandEnv: { ELECTRON_RUN_AS_NODE: "1" },
        cwd: undefined,
        idleTimeoutMs: 10 * 60 * 1000,
        ...(isolated ? { isolatedDesktop: true } : {}),
        ...(options.useCreator && options.creatorPath
          ? {
              creatorPath: options.creatorPath,
              targetSessionId: options.targetSessionId,
            }
          : {}),
      }),
    );
    helperIsolated = isolated;
    helperAcquired = true;
    return helper;
  };

  const toErrorResult = (error: unknown, toolName: string): CallToolResult => {
    const classified = classifyError(error);
    if (classified.code === DISPATCH_ERROR_CODES.HELPER_UNAVAILABLE) {
      // 熔断：后续调用直接失败，不再尝试拉起
      tripped = true;
    }
    return buildErrorResult(classified.code, classified.message, {
      tool: toolName,
      actionSent: classified.actionSent,
      detail: classified.detail,
    });
  };

  /**
   * 高风险动作确认。
   *
   * 模型通过 `requires_confirmation: true` 或 `risk: "delete" | "install" |
   * "payment" | "captcha" | "upload" | "permission"` 声明。runtime 不猜语义，
   * 只执行模型声明的确认。
   *
   * 两条路：
   * - 宿主注入了 `requestConfirmation`：直接弹宿主确认框。
   * - 未注入：返回 `confirmation_required` + 单次 `confirmation_id`，
   *   模型向用户确认后带 id 重试。
   */
  const issuedConfirmations = new Set<string>();
  const HIGH_RISK_ACTIONS = new Set([
    "delete",
    "install",
    "payment",
    "captcha",
    "upload",
    "permission",
  ]);

  const maybeRequireConfirmation = async (
    toolName: string,
    params: Record<string, unknown>,
  ): Promise<CallToolResult | undefined> => {
    const requires =
      params.requires_confirmation === true || params.requiresConfirmation === true;
    const risk = typeof params.risk === "string" ? params.risk : undefined;
    if (!requires && !(risk && HIGH_RISK_ACTIONS.has(risk))) return undefined;

    const confirmationId =
      typeof params.confirmation_id === "string"
        ? params.confirmation_id
        : typeof params.confirmationId === "string"
          ? params.confirmationId
          : undefined;
    if (confirmationId && issuedConfirmations.has(confirmationId)) {
      issuedConfirmations.delete(confirmationId);
      return undefined;
    }

    const summary =
      typeof params.confirmation_summary === "string"
        ? params.confirmation_summary
        : `${toolName}${risk ? ` (${risk})` : ""}`;

    if (options.requestConfirmation) {
      try {
        const approved = await options.requestConfirmation({
          tool: toolName,
          action: risk ?? "high-risk",
          summary,
        });
        if (!approved) {
          return buildErrorResult(
            DISPATCH_ERROR_CODES.CONFIRMATION_DENIED,
            "用户拒绝了该动作。不要重试，如实告知用户。",
            { tool: toolName, actionSent: false },
          );
        }
        return undefined;
      } catch {
        // 宿主确认通道不可用（客户端未声明 elicitation 能力、协议版本不支持等）：
        // 退回 confirmation_required 两步协议，不能把通道故障当成用户拒绝。
      }
    }

    const id = randomUUID();
    issuedConfirmations.add(id);
    return buildErrorResult(
      DISPATCH_ERROR_CODES.CONFIRMATION_REQUIRED,
      `该动作需要用户确认：${summary}。请向用户说明风险并取得同意后，带 confirmation_id 重试。`,
      {
        tool: toolName,
        actionSent: false,
        detail: { confirmation_id: id, summary, risk: risk ?? "high-risk" },
      },
    );
  };

  const execute = async (input: ComputerUseRuntimeExecuteInput): Promise<CallToolResult> => {
    if (disposed) {
      return buildErrorResult(
        DISPATCH_ERROR_CODES.HELPER_UNAVAILABLE,
        "runtime 已释放",
        { tool: input.toolName, actionSent: false },
      );
    }

    if (process.platform !== SUPPORTED_PLATFORM) {
      return buildErrorResult(
        DISPATCH_ERROR_CODES.UNSUPPORTED_PLATFORM,
        `Computer Use 当前仅支持 Windows（运行平台: ${process.platform}）`,
        { tool: input.toolName, actionSent: false },
      );
    }

    let leaseAcquired = false;

    try {
      const client = ensureHelper(input.context);
      // 动作前探活（spec §7.1 第一层）。失败即走一次性重启。
      await client.ensureReady();

      const params = (input.arguments ?? {}) as Record<string, unknown>;

      // 高风险动作确认：必须在任何 Helper 调用之前。
      const confirmation = await maybeRequireConfirmation(input.toolName, params);
      if (confirmation) return confirmation;

      // 预算来自会话上下文（用户设定），**不从 params 读**。
      // 这条是安全边界而非设计偏好：模型能自定预算，quiet 档就形同虚设。
      // context 未给时用环境默认值（同样不是模型能改的）。
      const policy = resolveBudget(input.context, envBudget);

      // 停止信号优先于一切：用户点「停止」后不能再有任何动作触达 Helper。
      // 停止工具本身必须放行，否则重复点「停止」会得到错误而不是确认。
      if (
        input.toolName !== SDK_METHODS.STOP_COMPUTER_CONTROL &&
        isStopped(input.context.sessionId, input.context.turnId)
      ) {
        return buildErrorResult(
          DISPATCH_ERROR_CODES.CONTROL_STOPPED,
          "电脑控制已被用户停止。不要重试；如需继续，请用户重新发起任务。",
          { tool: input.toolName, actionSent: false },
        );
      }

      // 循环上限：只对会改变 UI 的动作计数，观察类与停止工具不计入。
      if (
        MUTATING_METHODS.has(input.toolName) &&
        input.toolName !== SDK_METHODS.STOP_COMPUTER_CONTROL
      ) {
        const step = recordStep(input.context.sessionId, input.context.turnId);
        if (!step.allowed) {
          return buildErrorResult(
            DISPATCH_ERROR_CODES.CONTROL_STOPPED,
            step.reason === "max_steps"
              ? `本任务的动作数已达到上限（${MAX_STEPS_PER_TURN}）。已自动停止，避免反复打扰用户。`
              : "本任务持续时间已达到上限。已自动停止，避免长时间占用电脑。",
            {
              tool: input.toolName,
              actionSent: false,
              detail: { reason: step.reason },
            },
          );
        }
      }

      // 控制器租约：跨进程保证同一时间只有一个会话在改变电脑。
      // 按动作 acquire/release，而不是长期持有——一个会话做完一次点击后
      // 不应继续阻塞另一个会话。
      const needsLease =
        MUTATING_METHODS.has(input.toolName) &&
        input.toolName !== SDK_METHODS.STOP_COMPUTER_CONTROL;
      if (needsLease) {
        const lease = acquireController(input.context.sessionId);
        if (!lease.ok) {
          return buildErrorResult(
            DISPATCH_ERROR_CODES.CONTROLLER_BUSY,
            `另一个会话正在控制电脑（${lease.holder}）。请等待其结束或接管，不要重试。`,
            {
              tool: input.toolName,
              actionSent: false,
              detail: { holder: lease.holder },
            },
          );
        }
        leaseAcquired = true;
      }

      /**
       * 独立桌面 Beta：写操作后节流刷新预览帧。
       *
       * 预览面板轮询文件，这里最多每 500ms 补一帧，避免连续动作时
       * 每步都截图拖慢主流程。失败只影响预览，不影响动作结果。
       */
      let lastPreviewStateId: string | undefined;
      let lastPreviewWriteAt = 0;
      const refreshPreviewAfterWrite = (): void => {
        if (!(input.context.isolatedDesktop ?? envIsolatedDesktop)) return;
        const stateId = lastPreviewStateId;
        if (!stateId) return;
        const now = Date.now();
        if (now - lastPreviewWriteAt < 500) return;
        lastPreviewWriteAt = now;
        void client
          .screenshot({ stateId })
          .then((shot) => {
            if (shot.base64) writePreviewFrame(shot.base64);
          })
          .catch(() => undefined);
      };

      /**
       * 写操作用窗口队列串行化，读操作直连。
       *
       * 分界依据是「是否改变目标窗口的状态」：
       * - 读（list_windows / get_app_state / capture）：不排队。
       *   排队会让「两个任务同时观察」变成串行，白等且没有正确性收益。
       * - 写（点击 / 输入 / 设置值 / 拖拽）：排队。
       *   同窗口的两个写操作若交错，快照的 stateId 可能在两次操作之间失效，
       *   表现为「刚观察完就说元素不存在」——那是用户能感知的错。
       *
       * 跨窗口不互相阻塞：队列按 windowKey 分桶（见 window-lanes.ts）。
       *
       * **拿不到 windowKey 时直接执行**：那意味着调用方没有给 state_id
       * （例如 list_windows），这种请求本身不针对具体窗口，
       * 用一个临时 key 排队反而会造出无意义的串行。
       */
      const runWrite = async <T>(
        windowKey: string | undefined,
        action: () => Promise<T>,
      ): Promise<T> => {
        if (!windowKey) {
          const value = await action();
          refreshPreviewAfterWrite();
          return value;
        }
        const outcome = await windowLanes.run(windowKey, input.context?.sessionId, action);
        // 把排队诊断挂到结果上：用户问「为什么 B 变慢了」时，
        // 能直接指向「在等 A 的同窗口操作」，而不是含糊的「性能问题」。
        const result = outcome.value as
          | { structuredContent?: Record<string, unknown> }
          | undefined;
        if (result && typeof result === "object" && result.structuredContent) {
          result.structuredContent.queued_ms = outcome.queuedMs;
          if (outcome.waitedForSession) {
            result.structuredContent.waited_for_session = outcome.waitedForSession;
          }
        }
        refreshPreviewAfterWrite();
        return outcome.value;
      };

      /**
       * 从 params 里取目标窗口的键。
       *
       * 优先 `window_key`（调用方显式给出）。
       *
       * **已知局限**：动作只带 `state_id` 时这里拿不到 windowKey，
       * 会走直连路径（不排队）。要彻底解决需要在 Helper 侧
       * 按 state_id 返回所归属的 windowKey，那要改协议。
       * 当前的取舍是：宁可少排队，也不要为猜错窗口而错误串行——
       * 后者会让本该并行的两个任务互相等待，且很难解释。
       *
       * 缓解办法：调用方（SDK 适配层）在动作参数里带上 `window_key`。
       * `get_app_state` 的返回里已经有这个字段，拿它回填即可。
       */
      const explicitWindowKey = (): string | undefined => {
        const raw = params.window_key ?? params.windowKey;
        return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
      };

      /**
       * 按 stateId 反查窗口键。
       *
       * 观察时把 `stateId → windowKey` 登记到进程级映射里，
       * 动作时用 `state_id` 查回来。这样调用方不必额外传 `window_key`，
       * 排队也能正确分桶。
       *
       * 为什么用进程级映射而不是实例级：一个动作可能由 A 任务的 runtime
       * 发出，但快照是 B 任务的 runtime 观察的（共享同一 Helper）。
       * 实例级映射会漏掉这种情况。
       */
      const lookupWindowKey = (): string | undefined => {
        const explicit = explicitWindowKey();
        if (explicit) return explicit;
        const stateId = params.state_id ?? params.stateId;
        if (typeof stateId !== "string") return undefined;
        return windowKeyOfState(stateId);
      };

      // 方法名分发。
      //
      // 模型面是 SDK 的 14 个方法名（`left_click` / `type` / `key` …），
      // 不是 Helper 的内部名。适配层在 `sdk-contract.ts`，本函数只做路由。
      // 保留内部名（`act` / `click`）作为诊断入口，方便脚本直接驱动。
      switch (input.toolName) {
        case SDK_METHODS.LIST_APPS:
        case SDK_METHODS.LIST_WINDOWS:
          return await handleListWindows(client, input.toolName, params);

        case SDK_METHODS.LAUNCH_APP:
          return await handleLaunchApp(client, params, policy);

        case SDK_METHODS.RESTORE_WINDOW:
          return await handleRestoreWindow(client, params, policy);

        case SDK_METHODS.GET_APP_STATE:
          {
            const result = await handleGetAppState(client, params);
            // 独立桌面 Beta：把观察到的截图写到预览旁路文件，
            // 供 Desktop main 的右侧预览面板读取。
            if (input.context.isolatedDesktop ?? envIsolatedDesktop) {
              const image = result.content.find((block) => block.type === "image");
              if (image && image.type === "image") writePreviewFrame(image.data);
            }
            // 登记本次观察的窗口归属，供后续动作按 state_id 反查
            // （排队要按窗口分桶，见 window-lanes.ts）。
            const structured = result.structuredContent as
              | { state_id?: string; window?: { key?: string }; windowKey?: string }
              | undefined;
            if (structured?.state_id) {
              // 写操作后的预览刷新要用最近一次观察的 stateId。
              lastPreviewStateId = structured.state_id;
              // windowKey 在 structuredContent.window.key 里（SDK 的 appStateOf 形状），
              // 不是顶层字段。读错位置会让 stateId→windowKey 映射永远为空，
              // 后续只带 state_id 的动作就绕过了按窗口排队。
              rememberStateWindow(
                structured.state_id,
                structured.window?.key ?? structured.windowKey,
              );
            }
            return result;
          }

        // ---- 写操作：按窗口串行化 ----
        //
        // 这些都会改变目标窗口的状态，同窗口并发会让快照的 stateId
        // 在两次操作之间失效，表现为「刚观察完就说元素不存在」。
        // 跨窗口不互相阻塞（队列按 windowKey 分桶）。
        case SDK_METHODS.LEFT_CLICK:
          return await runWrite(lookupWindowKey(), () =>
            handleLeftClick(client, params, policy),
          );

        case SDK_METHODS.TYPE:
          return await runWrite(lookupWindowKey(), () =>
            handleType(client, params, policy),
          );

        case SDK_METHODS.KEY:
          return await runWrite(lookupWindowKey(), () =>
            handleKey(client, params, policy),
          );

        case SDK_METHODS.SCROLL:
          return await runWrite(lookupWindowKey(), () =>
            handleScroll(client, params, policy),
          );

        case SDK_METHODS.LEFT_CLICK_DRAG:
          return await runWrite(lookupWindowKey(), () =>
            handleDrag(client, params, policy),
          );

        case SDK_METHODS.SET_VALUE:
          return await runWrite(lookupWindowKey(), () =>
            handleSetValue(client, params, policy),
          );

        case SDK_METHODS.PASTE:
          return await runWrite(lookupWindowKey(), () =>
            handlePaste(client, params, policy),
          );

        case SDK_METHODS.PERFORM_ACTION:
          return await runWrite(lookupWindowKey(), () =>
            handlePerformAction(client, params, policy),
          );

        case SDK_METHODS.SELECT_TEXT:
          return await runWrite(lookupWindowKey(), () =>
            handleSelectText(client, params, policy),
          );

        case SDK_METHODS.REQUEST_ACCESS:
          return await handleRequestAccess(client, params);

        case SDK_METHODS.STOP_COMPUTER_CONTROL:
          return await handleStopComputerControl(input.context);

        // ---- 内部诊断入口（不属于模型面）----
        case TOOL_NAMES.GET_APP_STATE_INTERNAL:
          return await handleGetAppState(client, params);
        case TOOL_NAMES.ACT:
          return await handleActInternal(client, params, policy);
        case TOOL_NAMES.CLICK:
          return await handleLeftClick(client, params, policy);

        // ---- 会话诊断（不属于模型面，供脚本与「能不能操作别的会话」的判定）----
        case TOOL_NAMES.SESSIONS:
          return await handleSessions(client);

        case TOOL_NAMES.ISOLATED_DESKTOP:
          return await handleIsolatedDesktop(client);

        case TOOL_NAMES.WINDOW_OFFSCREEN:
          return await handleWindowOffscreen(client, params, policy);

        // ---- 按任务授权（不属于模型面，由宿主/UI 在用户确认后调用）----
        case TOOL_NAMES.GRANT_AUTHORIZATION: {
          const raw = params.authorization;
          const record =
            raw && typeof raw === "object" && !Array.isArray(raw)
              ? (raw as Record<string, unknown>)
              : {};
          const authorization = {
            windowActivation: record.windowActivation === true,
            windowRestore: record.windowRestore === true,
            physicalInjection: record.physicalInjection === true,
          };
          grantTaskAuthorization(
            input.context.sessionId,
            input.context.turnId,
            authorization,
          );
          return buildTextResult(
            "authorization granted for current task",
            {
              granted: true,
              session_id: input.context.sessionId,
              turn_id: input.context.turnId ?? null,
              authorization,
            },
          );
        }

        // ---- 控制器租约（不属于模型面，由宿主/UI 调用）----
        case TOOL_NAMES.CONTROLLER_STATUS:
          return buildTextResult("controller status", { ...controllerStatus() });

        case TOOL_NAMES.CONTROLLER_TAKEOVER:
          return buildTextResult("controller taken over", {
            ...takeoverController(input.context.sessionId),
          });

        case TOOL_NAMES.CONTROLLER_STOP: {
          const status = controllerStatus();
          if (status.holder) {
            requestStop(status.holder);
            releaseController(status.holder);
          }
          return buildTextResult("controller stopped", {
            stopped: status.holder !== null,
            previous_holder: status.holder,
          });
        }

        default:
          return buildErrorResult(
            DISPATCH_ERROR_CODES.UNKNOWN_TOOL,
            `未实现的工具: ${input.toolName}`,
            { tool: input.toolName, actionSent: false },
          );
      }
    } catch (error) {
      return toErrorResult(error, input.toolName);
    } finally {
      if (leaseAcquired) releaseController(input.context.sessionId);
    }
  };

  return {
    execute,
    async closeSession(context: ComputerUseRuntimeContext): Promise<void> {
      // 会话级状态在 Helper 内部按 windowKey 管理；关闭会话不需要清理 Helper。
      // 但停止信号、循环计数与按任务授权属于 runtime，必须随会话关闭一起清掉，
      // 否则同一 sessionId 复用时会被上一次的停止信号或授权误伤。
      clearSession(context.sessionId);
      clearSessionAuthorizations(context.sessionId);
      releaseController(context.sessionId);
    },
    async dispose(): Promise<void> {
      if (disposed) return;
      disposed = true;
      const current = helper;
      helper = undefined;

      // 共享的 Helper 不能由单个 runtime 直接 stop——别的 runtime 可能还在用，
      // 停掉会让它们全部变成 state_invalidated。归还引用即可，
      // 由注册表在最后一个使用者释放后延迟回收。
      if (helperAcquired && !options.helperFactory) {
        const entryPath = resolveHelperEntry(env);
        if (entryPath) {
          // 键必须与 acquire 时完全一致，否则引用计数会泄漏：
          // 释放了别的键（或干脆没命中），条目永远不归零，Helper 常驻不退。
          releaseHelper(helperKey(entryPath, helperIsolated), process.execPath);
        }
        return;
      }

      // 测试注入的客户端由本实例独占，直接停
      if (current) await current.stop();
    },
  };
}


/**
 * 解析 Helper 入口路径。
 *
 * 两处来源：
 * 1. 环境变量（打包态由 desktop 注入，指向 app.asar.unpacked 下的产物）
 * 2. 开发态：本包 dist 目录下
 *
 * 不做「找不到就静默用占位」的降级——那会让用户看到开关却功能不可用，
 * 比明确报错更糟。
 */
function resolveHelperEntry(env: Record<string, string | undefined>): string | undefined {
  const fromEnv = env.RASPBERRYCODE_CUA_HELPER_ENTRY?.trim();
  if (fromEnv) return fromEnv;

  try {
    // 本文件编译后位于 dist/runtime/，helper 在同级 dist/helper/
    const here = new URL(import.meta.url);
    const helperUrl = new URL("../helper/windows-helper.js", here);
    return helperUrl.pathname.replace(/^\/([A-Za-z]:)/, "$1");
  } catch {
    return undefined;
  }
}

export type { DispatchErrorCode };
