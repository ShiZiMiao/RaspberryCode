/**
 * 隐藏桌面运行时（Beta）。
 *
 * 目标：让 CUA 在一个用户看不见的 Windows 桌面上启动并操作应用，
 * 用户当前桌面完全不受影响。
 *
 * 关键约束：
 * - UIA 按桌面隔离，因此本模块必须在 Helper 启动早期调用 `SetThreadDesktop`，
 *   之后所有 UIA/窗口调用才会落在隐藏桌面。
 * - 不创建 Windows 子会话（那需要 SYSTEM 权限）；这里只创建当前会话内的桌面。
 * - 只支持通过 `launch_app` 新启动的应用，不能迁移已在用户桌面的窗口。
 */

import koffi from "koffi";

const GENERIC_ALL = 0x10000000;
const PROCESS_TERMINATE = 0x0001;
const STARTF_USESHOWWINDOW = 0x0001;
const SW_SHOWNOACTIVATE = 4;

const STARTUPINFOW = koffi.struct("CUA_STARTUPINFOW", {
  cb: "uint32",
  lpReserved: "char16_t *",
  lpDesktop: "char16_t *",
  lpTitle: "char16_t *",
  dwX: "uint32",
  dwY: "uint32",
  dwXSize: "uint32",
  dwYSize: "uint32",
  dwXCountChars: "uint32",
  dwYCountChars: "uint32",
  dwFillAttribute: "uint32",
  dwFlags: "uint32",
  wShowWindow: "uint16",
  cbReserved2: "uint16",
  lpReserved2: "uint8 *",
  hStdInput: "void *",
  hStdOutput: "void *",
  hStdError: "void *",
});

const PROCESS_INFORMATION = koffi.struct("CUA_PROCESS_INFORMATION", {
  hProcess: "void *",
  hThread: "void *",
  dwProcessId: "uint32",
  dwThreadId: "uint32",
});

interface DesktopApi {
  createDesktop: (
    name: string,
    device: unknown,
    devmode: unknown,
    flags: number,
    access: number,
    sa: unknown,
  ) => unknown;
  setThreadDesktop: (handle: unknown) => number;
  closeDesktop: (handle: unknown) => number;
  getThreadDesktop: (threadId: number) => unknown;
  getCurrentThreadId: () => number;
  createProcess: (
    app: string,
    commandLine: Buffer,
    processAttributes: unknown,
    threadAttributes: unknown,
    inheritHandles: number,
    creationFlags: number,
    environment: unknown,
    currentDirectory: unknown,
    startupInfo: Buffer,
    processInfo: Buffer,
  ) => number;
  searchPath: (
    path: unknown,
    file: string,
    ext: unknown,
    size: number,
    buffer: Buffer,
    filePart: unknown,
  ) => number;
  openProcess: (access: number, inherit: number, pid: number) => unknown;
  terminateProcess: (handle: unknown, code: number) => number;
  closeHandle: (handle: unknown) => number;
  getLastError: () => number;
}

let api: DesktopApi | undefined;

function getApi(): DesktopApi {
  if (api) return api;
  const user32 = koffi.load("user32.dll");
  const kernel32 = koffi.load("kernel32.dll");

  api = {
    createDesktop: user32.func(
      "void *__stdcall CreateDesktopW(const char16_t *name, const char16_t *device, void *devmode, uint32 flags, uint32 access, void *sa)",
    ) as unknown as DesktopApi["createDesktop"],
    setThreadDesktop: user32.func(
      "int __stdcall SetThreadDesktop(void *hDesk)",
    ) as unknown as (handle: unknown) => number,
    closeDesktop: user32.func(
      "int __stdcall CloseDesktop(void *hDesk)",
    ) as unknown as (handle: unknown) => number,
    getThreadDesktop: user32.func(
      "void *__stdcall GetThreadDesktop(uint32 threadId)",
    ) as unknown as (threadId: number) => unknown,
    getCurrentThreadId: kernel32.func(
      "uint32 __stdcall GetCurrentThreadId()",
    ) as unknown as () => number,
    createProcess: kernel32.func(
      "int __stdcall CreateProcessW(const char16_t *app, char16_t *cmd, void *pa, void *ta, int inherit, uint32 flags, void *env, const char16_t *cwd, void *si, void *pi)",
    ) as unknown as (
      app: string,
      commandLine: Buffer,
      processAttributes: unknown,
      threadAttributes: unknown,
      inheritHandles: number,
      creationFlags: number,
      environment: unknown,
      currentDirectory: unknown,
      startupInfo: Buffer,
      processInfo: Buffer,
    ) => number,
    searchPath: kernel32.func(
      "uint32 __stdcall SearchPathW(const char16_t *path, const char16_t *file, const char16_t *ext, uint32 len, _Out_ char16_t *buffer, void *filePart)",
    ) as unknown as DesktopApi["searchPath"],
    openProcess: kernel32.func(
      "void *__stdcall OpenProcess(uint32 access, int inherit, uint32 pid)",
    ) as unknown as (access: number, inherit: number, pid: number) => unknown,
    terminateProcess: kernel32.func(
      "int __stdcall TerminateProcess(void *process, uint32 code)",
    ) as unknown as (handle: unknown, code: number) => number,
    closeHandle: kernel32.func(
      "int __stdcall CloseHandle(void *handle)",
    ) as unknown as (handle: unknown) => number,
    getLastError: kernel32.func("uint32 __stdcall GetLastError()") as unknown as () => number,
  };
  return api;
}

export interface IsolatedDesktopState {
  enabled: boolean;
  desktopName?: string;
  launchedPid?: number;
  error?: string;
}

let desktopHandle: unknown;
let originalDesktopHandle: unknown;
let desktopName: string | undefined;
let launchedPid: number | undefined;
let lastError: string | undefined;

/** 当前隔离桌面状态。 */
export function isolatedDesktopState(): IsolatedDesktopState {
  return {
    enabled: desktopName !== undefined,
    ...(desktopName ? { desktopName } : {}),
    ...(launchedPid !== undefined ? { launchedPid } : {}),
    ...(lastError ? { error: lastError } : {}),
  };
}

/**
 * 创建并切换到隐藏桌面。
 *
 * 必须在任何 UIA/窗口调用之前执行。失败时返回 false，调用方应退出 Helper，
 * 不能静默回退到用户桌面——那会让用户以为应用在隔离环境里。
 */
export function createIsolatedDesktop(): boolean {
  if (desktopName) return true;
  try {
    const fn = getApi();
    originalDesktopHandle = fn.getThreadDesktop(fn.getCurrentThreadId());
    const name = `raspberrycode-cua-${process.pid}-${Date.now().toString(36)}`;
    const handle = fn.createDesktop(name, null, null, 0, GENERIC_ALL, null);
    if (!handle) {
      lastError = `CreateDesktopW 失败（${fn.getLastError()}）`;
      return false;
    }
    if (!fn.setThreadDesktop(handle)) {
      lastError = `SetThreadDesktop 失败（${fn.getLastError()}）`;
      fn.closeDesktop(handle);
      return false;
    }
    desktopHandle = handle;
    desktopName = name;
    lastError = undefined;
    return true;
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error);
    return false;
  }
}

/** 解析可执行文件路径。只支持绝对路径或 PATH 中的 exe。 */
function resolveExecutable(app: string): string | undefined {
  const trimmed = app.trim();
  if (!trimmed) return undefined;
  if (/^[a-zA-Z]:[\\/]/u.test(trimmed) || trimmed.toLowerCase().endsWith(".exe")) {
    return trimmed;
  }
  // 裸名称：用 SearchPathW 在 PATH 中查找。
  try {
    const fn = getApi();
    const buffer = Buffer.alloc(32_768);
    const length = fn.searchPath(null, trimmed, null, buffer.length / 2, buffer, null);
    if (length <= 0) return undefined;
    return buffer.toString("utf16le", 0, length * 2);
  } catch {
    return undefined;
  }
}

export interface IsolatedLaunchResult {
  ok: boolean;
  pid: number | null;
  message: string;
}

/**
 * 在隐藏桌面上启动应用。
 *
 * 只支持 exe 路径或 PATH 中的可执行文件名；显示名/AUMID 在隔离模式下
 * 无法可靠解析，明确拒绝而不是猜一个。
 */
export function launchOnIsolatedDesktop(app: string): IsolatedLaunchResult {
  if (!desktopName) {
    return { ok: false, pid: null, message: "隔离桌面尚未创建。" };
  }
  const exe = resolveExecutable(app);
  if (!exe) {
    return {
      ok: false,
      pid: null,
      message:
        `隔离桌面只支持可执行文件路径或 PATH 中的 exe，无法解析 "${app}"。` +
        "请改用绝对路径（例如 C:\\Windows\\System32\\notepad.exe）。",
    };
  }

  try {
    const fn = getApi();
    const startupInfo = Buffer.alloc(koffi.sizeof(STARTUPINFOW));
    // lpDesktop 是 char16_t*：单独分配 UTF-16 缓冲并保持到 CreateProcessW 返回。
    const desktopNameBuffer = Buffer.from(`${desktopName}\0`, "utf16le");
    koffi.encode(startupInfo, STARTUPINFOW, {
      cb: koffi.sizeof(STARTUPINFOW),
      lpReserved: null,
      lpDesktop: desktopNameBuffer,
      lpTitle: null,
      dwX: 0,
      dwY: 0,
      dwXSize: 0,
      dwYSize: 0,
      dwXCountChars: 0,
      dwYCountChars: 0,
      dwFillAttribute: 0,
      dwFlags: STARTF_USESHOWWINDOW,
      wShowWindow: SW_SHOWNOACTIVATE,
      cbReserved2: 0,
      lpReserved2: null,
      hStdInput: null,
      hStdOutput: null,
      hStdError: null,
    });
    const processInfo = Buffer.alloc(koffi.sizeof(PROCESS_INFORMATION));
    const commandLine = Buffer.from(`"${exe}"\0`, "utf16le");
    const ok = fn.createProcess(exe, commandLine, null, null, 0, 0, null, null, startupInfo, processInfo);
    if (!ok) {
      return {
        ok: false,
        pid: null,
        message: `CreateProcessW 失败（${fn.getLastError()}）。`,
      };
    }
    const info = koffi.decode(processInfo, PROCESS_INFORMATION) as {
      hProcess: unknown;
      hThread: unknown;
      dwProcessId: number;
    };
    fn.closeHandle(info.hThread);
    fn.closeHandle(info.hProcess);
    launchedPid = info.dwProcessId;
    return {
      ok: true,
      pid: launchedPid,
      message: `已在隔离桌面启动 ${exe}（pid=${launchedPid}）。`,
    };
  } catch (error) {
    return {
      ok: false,
      pid: null,
      message: `隔离桌面启动失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/** 终止隔离桌面上启动的应用。 */
export function terminateIsolatedApp(): void {
  if (launchedPid === undefined) return;
  try {
    const fn = getApi();
    const handle = fn.openProcess(PROCESS_TERMINATE, 0, launchedPid);
    if (handle) {
      fn.terminateProcess(handle, 1);
      fn.closeHandle(handle);
    }
  } catch {
    // 进程可能已退出
  }
  launchedPid = undefined;
}

/** 切回原桌面并关闭隐藏桌面。Helper 退出前调用。 */
export function closeIsolatedDesktop(): void {
  terminateIsolatedApp();
  if (!desktopHandle) return;
  try {
    const fn = getApi();
    if (originalDesktopHandle) {
      fn.setThreadDesktop(originalDesktopHandle);
    }
    fn.closeDesktop(desktopHandle);
  } catch {
    // 进程退出会回收句柄
  }
  desktopHandle = undefined;
  desktopName = undefined;
}

/**
 * Helper 启动时确保隔离桌面就绪。
 *
 * 失败直接退出，不能静默回退到用户桌面——那会让用户以为应用在隔离环境里。
 */
export function ensureIsolatedDesktopOrExit(enabled: boolean): void {
  if (!enabled || createIsolatedDesktop()) return;
  process.stderr.write(
    `${JSON.stringify({ event: "isolated_desktop_failed", ...isolatedDesktopState() })}\n`,
  );
  process.exit(1);
}
