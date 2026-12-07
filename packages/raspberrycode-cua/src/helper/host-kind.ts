/**
 * 宿主分类。
 *
 * 用途是给收据与派发策略一个比 `frameworkId` 更稳定的标签：
 * 同一个框架在不同版本里 `FrameworkId` 可能变化（Qt5/Qt6、WPF/WinUI3），
 * 而窗口类名的前缀更稳定。
 *
 * 分类只作为**解释与提示**，不替代实测能力：
 * 实测已证明「是不是 Qt」不能决定 UIA 树是否可用（Qt5 7 节点、Qt6 85 节点）。
 * 真正的路径选择仍以 `AppCapability` 的节点数与 PostMessage 验证结果为准。
 */

export type HostKind =
  | "chromium"
  | "winui3"
  | "wpf"
  | "vcl"
  | "qt"
  | "win32"
  | "unknown";

/**
 * 由 FrameworkId 与窗口类名推断宿主类型。
 *
 * 判定顺序从具体到宽泛：先看明确的框架标识，再看类名前缀，
 * 最后退回 Win32 / unknown。
 */
export function hostKindOf(
  frameworkId: string | undefined,
  className: string | undefined,
): HostKind {
  const framework = (frameworkId ?? "").toLowerCase();
  const windowClass = (className ?? "").toLowerCase();

  if (
    framework.includes("chrome") ||
    framework.includes("chromium") ||
    windowClass.includes("chrome_widgetwin")
  ) {
    return "chromium";
  }
  if (
    framework.includes("winui") ||
    windowClass.includes("microsoft.ui.") ||
    windowClass.includes("winuicore")
  ) {
    return "winui3";
  }
  if (framework === "wpf" || windowClass.includes("hwndwrapper")) {
    return "wpf";
  }
  if (framework.includes("qt") || windowClass.startsWith("qt")) {
    return "qt";
  }
  // VCL（Delphi/C++Builder）的窗口类名通常以 T 开头：TForm、TApplication。
  if (framework.includes("vcl") || /^t[a-z]/u.test(windowClass)) {
    return "vcl";
  }
  if (framework === "win32" || framework === "winforms") return "win32";
  return "unknown";
}
