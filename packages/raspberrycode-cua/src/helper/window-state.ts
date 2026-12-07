/**
 * 窗口状态探测与动作守卫。
 *
 * 零打扰策略的执行层落点：runtime 决定「用户允许什么」，
 * Helper 负责在执行前读取目标的真实状态，并在越界时**在调用任何
 * 注入 API 之前**拒绝。
 *
 * 为什么守卫必须在这里而不是只在 runtime：
 * runtime 拿不到窗口的实时状态（最小化/前台/提权），只能按用户设置放行。
 * 若 Helper 不复查，一条「预算 unrestricted + 已授权物理注入」的请求
 * 仍可能把用户最小化的窗口弹出来——那正是三原则里最不能接受的一种打扰。
 *
 * 本模块只读状态，不改变窗口。所有 Win32 绑定都是懒加载，
 * 非 Windows 或 API 不可用时返回 undefined，由调用方按「无法判定」处理。
 */

import koffi from "koffi";

/** 目标窗口的实时状态。字段含义见 spec §3.3。 */
export interface WindowState {
  isForeground: boolean;
  isMinimized: boolean;
  isVisible: boolean;
  isElevated: boolean;
  isLayered: boolean;
}

/** 守卫拒绝码。与 runtime 的错误码保持一致。 */
export type WindowGuardCode =
  | "window_restore_not_authorized"
  | "window_activation_not_authorized";

export type WindowGuardDecision =
  | { allowed: true }
  | { allowed: false; code: WindowGuardCode; message: string };

/** 动作对窗口状态的要求。 */
export interface WindowGuardOptions {
  /** 用户是否允许激活后台窗口。 */
  allowWindowActivation: boolean;
  /** 用户是否允许恢复最小化窗口。 */
  allowWindowRestore: boolean;
  /** 该动作是否会把窗口切到前台（UIA 语义动作、聚焦等）。 */
  requiresActivation: boolean;
}

/**
 * 判断动作是否允许。
 *
 * 顺序：先看最小化（恢复比激活更严格），再看后台激活。
 * 状态未知时放行——探测失败不应让所有动作都不可用；
 * 真正的注入路径还有 runtime 的授权检查兜底。
 */
export function assertWindowActionAllowed(
  state: WindowState | undefined,
  options: WindowGuardOptions,
): WindowGuardDecision {
  if (!state) return { allowed: true };

  if (state.isMinimized && !options.allowWindowRestore) {
    return {
      allowed: false,
      code: "window_restore_not_authorized",
      message:
        "目标窗口已最小化；恢复它会弹出窗口，但用户尚未开启“允许恢复最小化窗口”。" +
        "不要重试，如实告知用户。",
    };
  }

  if (options.requiresActivation && !state.isForeground && !options.allowWindowActivation) {
    return {
      allowed: false,
      code: "window_activation_not_authorized",
      message:
        "目标窗口在后台；激活它会切走用户当前窗口，但用户尚未开启“允许激活后台窗口”。" +
        "前台应用不受影响。不要重试，如实告知用户。",
    };
  }

  return { allowed: true };
}

/**
 * 物理注入的守卫。
 *
 * 物理注入本身已由用户显式授权（会抢键鼠），因此不再单独要求
 * `allowWindowActivation`；但「把最小化窗口弹出来」是另一件事，
 * 必须检查 `allowWindowRestore`。
 */
export function assertPhysicalTargetAllowed(
  state: WindowState | undefined,
  allowWindowRestore: boolean,
): WindowGuardDecision {
  return assertWindowActionAllowed(state, {
    allowWindowActivation: true,
    allowWindowRestore,
    requiresActivation: false,
  });
}

/** 带预算的守卫请求。 */
export interface WindowActionGuardRequest extends WindowGuardOptions {
  budget: "quiet" | "balanced" | "unrestricted";
}

/**
 * 守卫 + 抛错版本，供 Helper 的 handler 直接调用。
 *
 * 预算检查也在这里做一次：恢复最小化窗口需要 `unrestricted`，
 * 与 runtime 的 `assertActionAllowed` 保持一致。
 */
export function assertWindowActionOrThrow(
  hwnd: bigint | undefined,
  options: WindowActionGuardRequest,
): void {
  const state = hwnd ? getWindowState(hwnd) : undefined;
  const decision = assertWindowActionAllowed(state, options);
  if (!decision.allowed) {
    throw Object.assign(new Error(decision.message), { code: decision.code });
  }
  if (state?.isMinimized && options.budget !== "unrestricted") {
    throw Object.assign(
      new Error(
        `恢复最小化窗口需要预算 unrestricted，当前为 ${options.budget}。这是用户的设定，不能由调用方修改。`,
      ),
      { code: "foreground_required" },
    );
  }
}

// ---------------------------------------------------------------------------
// Win32 绑定
// ---------------------------------------------------------------------------

const GWL_EXSTYLE = -20;
const WS_EX_LAYERED = 0x0008_0000;
const GA_ROOT = 2;
const GW_HWNDNEXT = 2;

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const TOKEN_QUERY = 0x0008;
const TOKEN_ELEVATION = 20;

type RawFn = (...args: unknown[]) => unknown;

interface WindowStateApi {
  getForegroundWindow: () => unknown;
  getAncestor: (hwnd: unknown, flags: number) => unknown;
  isIconic: (hwnd: unknown) => number;
  isWindowVisible: (hwnd: unknown) => number;
  getWindowLongPtr: (hwnd: unknown, index: number) => number | bigint;
  getWindowThreadProcessId: (hwnd: unknown, pidBuffer: Buffer) => number;
  getTopWindow: (hwnd: unknown) => unknown;
  getWindow: (hwnd: unknown, command: number) => unknown;
  openProcess: (access: number, inherit: number, pid: number) => unknown;
  queryFullProcessImageName: (
    process: unknown,
    flags: number,
    buffer: Buffer,
    size: number[],
  ) => number;
  closeHandle: (handle: unknown) => number;
  openProcessToken: (process: unknown, access: number, tokenBuffer: Buffer) => number;
  getTokenInformation: (
    token: unknown,
    infoClass: number,
    info: Buffer,
    length: number,
    returnLength: number[],
  ) => number;
}

let api: WindowStateApi | undefined;
let apiFailed = false;

function getApi(): WindowStateApi | undefined {
  if (api) return api;
  if (apiFailed) return undefined;
  if (process.platform !== "win32") {
    apiFailed = true;
    return undefined;
  }

  try {
    const user32 = koffi.load("user32.dll");
    const kernel32 = koffi.load("kernel32.dll");
    const advapi32 = koffi.load("advapi32.dll");

    api = {
      getForegroundWindow: user32.func(
        "void *__stdcall GetForegroundWindow()",
      ) as unknown as RawFn,
      getAncestor: user32.func(
        "void *__stdcall GetAncestor(void *hwnd, uint32 flags)",
      ) as unknown as RawFn,
      isIconic: user32.func(
        "int __stdcall IsIconic(void *hwnd)",
      ) as unknown as (hwnd: unknown) => number,
      isWindowVisible: user32.func(
        "int __stdcall IsWindowVisible(void *hwnd)",
      ) as unknown as (hwnd: unknown) => number,
      getWindowLongPtr: user32.func(
        "intptr __stdcall GetWindowLongPtrW(void *hwnd, int index)",
      ) as unknown as (hwnd: unknown, index: number) => number | bigint,
      getWindowThreadProcessId: user32.func(
        "uint32 __stdcall GetWindowThreadProcessId(void *hwnd, _Out_ uint32 *pid)",
      ) as unknown as (hwnd: unknown, pidBuffer: Buffer) => number,
      getTopWindow: user32.func("void *__stdcall GetTopWindow(void *hwnd)") as unknown as RawFn,
      getWindow: user32.func(
        "void *__stdcall GetWindow(void *hwnd, uint32 command)",
      ) as unknown as RawFn,
      openProcess: kernel32.func(
        "void *__stdcall OpenProcess(uint32 access, int inherit, uint32 pid)",
      ) as unknown as RawFn,
      queryFullProcessImageName: kernel32.func(
        "int __stdcall QueryFullProcessImageNameW(void *process, uint32 flags, _Out_ char16_t *name, _Inout_ uint32 *size)",
      ) as unknown as (
        process: unknown,
        flags: number,
        buffer: Buffer,
        size: number[],
      ) => number,
      closeHandle: kernel32.func(
        "int __stdcall CloseHandle(void *handle)",
      ) as unknown as (handle: unknown) => number,
      openProcessToken: advapi32.func(
        "int __stdcall OpenProcessToken(void *process, uint32 access, _Out_ void **token)",
      ) as unknown as (process: unknown, access: number, tokenBuffer: Buffer) => number,
      getTokenInformation: advapi32.func(
        "int __stdcall GetTokenInformation(void *token, int infoClass, _Out_ void *info, uint32 length, _Out_ uint32 *returnLength)",
      ) as unknown as (
        token: unknown,
        infoClass: number,
        info: Buffer,
        length: number,
        returnLength: number[],
      ) => number,
    };
    return api;
  } catch {
    apiFailed = true;
    return undefined;
  }
}

/** 句柄 bigint → koffi 指针。 */
function hwndToPointer(hwnd: bigint): unknown {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64LE(hwnd);
  return koffi.decode(buffer, "void *");
}

/** koffi 指针 → 句柄 bigint。 */
function pointerToHwnd(pointer: unknown): bigint {
  if (!pointer) return 0n;
  const buffer = Buffer.alloc(8);
  koffi.encode(buffer, "void *", pointer);
  return buffer.readBigUInt64LE(0);
}

/**
 * 目标进程是否提权。
 *
 * 打不开进程时按「提权」处理：普通权限进程通常可以拿到
 * `PROCESS_QUERY_LIMITED_INFORMATION`，打不开往往意味着对方完整性级别更高。
 * 保守判定只会让动作被拒绝，不会造成越权。
 */
function isProcessElevated(pid: number): boolean {
  const fn = getApi();
  if (!fn) return false;

  const handle = fn.openProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
  if (!handle) return true;

  try {
    const tokenBuffer = Buffer.alloc(8);
    if (!fn.openProcessToken(handle, TOKEN_QUERY, tokenBuffer)) return true;
    const token = koffi.decode(tokenBuffer, "void *");
    if (!token) return true;

    try {
      const info = Buffer.alloc(4);
      const returnLength = [0];
      if (!fn.getTokenInformation(token, TOKEN_ELEVATION, info, 4, returnLength)) {
        return true;
      }
      return info.readUInt32LE(0) !== 0;
    } finally {
      fn.closeHandle(token);
    }
  } finally {
    fn.closeHandle(handle);
  }
}

/** 读窗口所属进程号。 */
export function getWindowProcessId(hwnd: bigint): number | undefined {
  const fn = getApi();
  if (!fn) return undefined;
  const pidBuffer = Buffer.alloc(4);
  const threadId = fn.getWindowThreadProcessId(hwndToPointer(hwnd), pidBuffer) as number;
  if (!threadId) return undefined;
  const pid = pidBuffer.readUInt32LE(0);
  return pid === 0 ? undefined : pid;
}

/** 读进程可执行文件完整路径。 */
export function getProcessImageName(pid: number): string | undefined {
  const fn = getApi();
  if (!fn) return undefined;

  const handle = fn.openProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
  if (!handle) return undefined;

  try {
    const buffer = Buffer.alloc(32_768);
    const size = [buffer.length / 2];
    if (!fn.queryFullProcessImageName(handle, 0, buffer, size)) return undefined;
    const length = size[0] ?? 0;
    if (length <= 0) return undefined;
    return buffer.toString("utf16le", 0, length * 2);
  } finally {
    fn.closeHandle(handle);
  }
}

/**
 * 枚举顶层窗口（Z 序）。
 *
 * 用 `GetTopWindow` + `GetWindow(GW_HWNDNEXT)` 而不是 `EnumWindows`：
 * 后者需要注册回调，koffi 的回调生命周期管理更容易出错；
 * 这里只需要一份句柄列表，循环足够。
 */
export function listTopLevelWindows(): bigint[] {
  const fn = getApi();
  if (!fn) return [];

  const windows: bigint[] = [];
  let current = pointerToHwnd(fn.getTopWindow(null));
  // 防御性上限：窗口链异常时不能无限循环。
  for (let guard = 0; current !== 0n && guard < 4096; guard += 1) {
    windows.push(current);
    current = pointerToHwnd(fn.getWindow(hwndToPointer(current), GW_HWNDNEXT));
  }
  return windows;
}

/**
 * 读取窗口状态。
 *
 * 非 Windows 或 API 不可用时返回 undefined——调用方按「无法判定」处理，
 * 不制造假阴性。
 */
export function getWindowState(hwnd: bigint): WindowState | undefined {
  const fn = getApi();
  if (!fn) return undefined;

  const foreground = pointerToHwnd(fn.getForegroundWindow());
  const root = pointerToHwnd(fn.getAncestor(hwndToPointer(hwnd), GA_ROOT));
  const foregroundRoot =
    foreground !== 0n
      ? pointerToHwnd(fn.getAncestor(hwndToPointer(foreground), GA_ROOT))
      : 0n;

  const pid = getWindowProcessId(hwnd);
  const exStyle = Number(fn.getWindowLongPtr(hwndToPointer(hwnd), GWL_EXSTYLE));

  return {
    isForeground: foreground === hwnd || (root !== 0n && root === foregroundRoot),
    isMinimized: (fn.isIconic(hwndToPointer(hwnd)) as number) !== 0,
    isVisible: (fn.isWindowVisible(hwndToPointer(hwnd)) as number) !== 0,
    isElevated: pid !== undefined ? isProcessElevated(pid) : false,
    isLayered: (exStyle & WS_EX_LAYERED) !== 0,
  };
}
