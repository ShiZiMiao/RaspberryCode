/**
 * 表面（surface）与菜单关联模型。
 *
 * 一个进程可能有多个顶层窗口：主窗口、模态对话框、弹出菜单、提示框。
 * 模型只看到「当前快照的窗口」时，很容易把「弹窗挡住了主窗口」
 * 误判成「元素消失了」。本模块把这些窗口整理成带角色与归属的表面列表，
 * 让收据能直接说明「谁挡住了谁」。
 *
 * 判定只依赖类名、标题与尺寸——不做额外 Win32 调用，
 * 因此可以在每次观察时低成本地生成。
 */

export type SurfaceKind = "main" | "modal" | "popup" | "menu" | "tooltip" | "other";

export interface SurfaceInput {
  windowId: string;
  title: string;
  className: string;
  bounds?: { left: number; top: number; width: number; height: number };
}

export interface SurfaceInfo extends SurfaceInput {
  kind: SurfaceKind;
  isModal: boolean;
  /** 菜单/弹窗的归属窗口。当前以主窗口为归属。 */
  ownerWindowId?: string;
}

/**
 * 分类单个表面。
 *
 * Windows 标准类名：
 * - `#32770`：对话框（可能是模态）
 * - `#32768`：菜单
 * - `#32769`：桌面
 */
export function classifySurface(input: SurfaceInput): SurfaceKind {
  const className = input.className.toLowerCase();

  if (className === "#32770") return "modal";
  if (className === "#32768") return "menu";
  if (className === "#32769") return "other";
  if (className.includes("tooltip") || className.includes("tool_tip")) return "tooltip";

  const bounds = input.bounds;
  if (bounds) {
    // 小尺寸、无标题的顶层窗口通常是弹出面板/补全列表。
    const small = bounds.width > 0 && bounds.height > 0 && bounds.width <= 480 && bounds.height <= 480;
    if (small && !input.title.trim()) return "popup";
  }

  return "main";
}

/**
 * 构造表面列表。
 *
 * `main` 是当前快照的窗口；`related` 是同进程的其他顶层窗口。
 * 菜单/弹窗/提示框的归属统一指向主窗口——在没有 owner 句柄的情况下，
 * 这是最接近事实的近似。
 */
export function buildSurfaces(main: SurfaceInput, related: readonly SurfaceInput[]): SurfaceInfo[] {
  const mainKind = classifySurface(main);
  const surfaces: SurfaceInfo[] = [
    {
      ...main,
      kind: mainKind === "main" ? "main" : "other",
      isModal: mainKind === "modal",
    },
  ];

  for (const window of related) {
    const kind = classifySurface(window);
    surfaces.push({
      ...window,
      kind,
      isModal: kind === "modal",
      ...(kind === "modal" || kind === "popup" || kind === "menu" || kind === "tooltip"
        ? { ownerWindowId: main.windowId }
        : {}),
    });
  }

  return surfaces;
}

/** 找出阻塞主窗口的模态表面（第一个即可）。 */
export function findModalBlocker(surfaces: readonly SurfaceInfo[]): SurfaceInfo | undefined {
  return surfaces.find((surface) => surface.isModal && surface.kind === "modal");
}

/** 找出与主窗口关联的菜单表面。 */
export function findAssociatedMenu(
  surfaces: readonly SurfaceInfo[],
): SurfaceInfo | undefined {
  return surfaces.find((surface) => surface.kind === "menu");
}
