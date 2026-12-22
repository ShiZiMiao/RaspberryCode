// @vitest-environment jsdom

import { createElement } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DesktopCommandIds } from "@raspberrycode/shared";
import { TID_WORKSPACE_HELP_MENU_RESOURCE_MANAGER } from "@raspberrycode/shared/test-ids";

vi.mock("@/i18n/IntlProvider.js", () => ({
  useRaspberryCodeIntl: () => ({
    intl: {
      formatMessage: ({ id }: { id: string }) => id,
    },
    locale: "zh-CN",
  }),
}));

const captured = vi.hoisted(() => ({
  zsrcUrl: null as string | null,
  loading: false,
  openExternal: vi.fn(),
  exportLogs: vi.fn(async () => ({ success: true })),
  toast: vi.fn(() => 7),
  dismissToast: vi.fn(),
  menuItems: [] as Array<{
    label: string;
    testId?: string;
    disabled?: boolean;
    onSelect: (() => void | Promise<void>) | undefined;
  }>,
  executeDesktopCommand: vi.fn(async () => undefined),
}));

vi.mock("@/components/ui/dropdown-menu.js", () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => createElement("div", null, children),
  DropdownMenuContent: ({ children }: { children: ReactNode }) =>
    createElement("div", null, children),
  DropdownMenuItem: ({
    children,
    onSelect,
    disabled,
    "data-testid": testId,
  }: {
    children: ReactNode;
    onSelect?: () => void | Promise<void>;
    disabled?: boolean;
    "data-testid"?: string;
  }) => {
    const label = Array.isArray(children)
      ? children.filter((child) => typeof child === "string").join("")
      : typeof children === "string"
        ? children
        : "";
    captured.menuItems.push({ label, testId, onSelect, disabled });
    return createElement("div", { "data-testid": testId }, children);
  },
  DropdownMenuSeparator: () => createElement("hr"),
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) =>
    createElement("div", null, children),
}));

vi.mock("@/ControlHintTooltip.js", () => ({
  ControlHintTooltip: ({ children }: { children: ReactNode }) =>
    createElement("div", null, children),
}));

vi.mock("@/components/ui/toast.js", () => ({
  toast: captured.toast,
  dismissToast: captured.dismissToast,
}));

vi.mock("@/hooks/usePlatform.js", () => ({
  usePlatform: () => ({
    captureWindowScreenshot: vi.fn(async () => null),
    executeDesktopCommand: captured.executeDesktopCommand,
    exportLogs: captured.exportLogs,
    openExternal: captured.openExternal,
  }),
}));

vi.mock("@/hooks/useVulnerabilityReportUrl.js", () => ({
  useVulnerabilityReportUrl: () => ({ url: captured.zsrcUrl, loading: captured.loading }),
}));

describe("WorkspaceHelpMenuButton", () => {
  async function render(isDesktop: boolean | undefined) {
    captured.menuItems = [];
    captured.executeDesktopCommand.mockClear();
    captured.exportLogs.mockClear();
    captured.toast.mockClear();
    captured.dismissToast.mockClear();
    const { WorkspaceHelpMenuButton } = await import("@/WorkspaceHelpMenuButton.js");
    return renderToStaticMarkup(createElement(WorkspaceHelpMenuButton, { isDesktop }));
  }

  it("桌面和 Web 的漏洞入口位于菜单首项，打开配置地址；缺失时隐藏", async () => {
    for (const desktop of [true, false]) {
      captured.zsrcUrl = "https://security.example.test/report";
      captured.openExternal.mockClear();
      try {
        await render(desktop);
        const index = captured.menuItems.findIndex(
          (item) => item.label === "workspaceHeader.help.reportVulnerability",
        );
        expect(index).toBe(0);
        await captured.menuItems[index]?.onSelect?.();
        expect(captured.openExternal).toHaveBeenCalledExactlyOnceWith(captured.zsrcUrl);
      } finally {
        captured.zsrcUrl = null;
      }
      expect(await render(desktop)).not.toContain("workspaceHeader.help.reportVulnerability");
    }
  });

  it("冷缓存加载项不可触发外链，有效配置到达时保留原位置与文案", async () => {
    captured.loading = true;
    captured.openExternal.mockClear();
    try {
      await render(true);
      const before = captured.menuItems.map((item) => item.label);
      const item = captured.menuItems.find(
        (item) => item.label === "workspaceHeader.help.reportVulnerability",
      );
      expect(item).toMatchObject({ disabled: true, onSelect: undefined });
      captured.loading = false;
      captured.zsrcUrl = "https://security.example.test/report";
      await render(true);
      expect(captured.menuItems.map((item) => item.label)).toEqual(before);
      expect(
        captured.menuItems.find((item) => item.label === "workspaceHeader.help.reportVulnerability")
          ?.disabled,
      ).toBe(false);
      expect(captured.openExternal).not.toHaveBeenCalled();
    } finally {
      captured.loading = false;
      captured.zsrcUrl = null;
    }
  });

  it("桌面端渲染资源管理器项，点击走 OpenResourceManager 命令", async () => {
    // 原因：Windows/Linux 没有原生菜单栏，自绘箭头菜单也已下线，问号菜单是资源管理器唯一入口。
    const html = await render(true);

    expect(html).toContain("titleBar.menu.help.resourceManager");
    const item = captured.menuItems.find(
      (entry) => entry.testId === TID_WORKSPACE_HELP_MENU_RESOURCE_MANAGER,
    );
    expect(item).toBeDefined();
    await item!.onSelect?.();
    expect(captured.executeDesktopCommand).toHaveBeenCalledWith(
      DesktopCommandIds.OpenResourceManager,
    );
  });

  it("Web 端（isDesktop 缺省 / false）不渲染资源管理器项", async () => {
    for (const isDesktop of [undefined, false]) {
      const html = await render(isDesktop);
      expect(html).not.toContain("titleBar.menu.help.resourceManager");
      expect(
        captured.menuItems.some(
          (entry) => entry.testId === TID_WORKSPACE_HELP_MENU_RESOURCE_MANAGER,
        ),
      ).toBe(false);
    }
  });

  it("桌面端关于项位于最后，点击复用 ShowAbout", async () => {
    await render(true);
    const index = captured.menuItems.findIndex(
      (entry) => entry.label === "titleBar.menu.help.about",
    );
    expect(index).toBeGreaterThan(0);
    expect(index).toBe(captured.menuItems.length - 1);
    await captured.menuItems[index]?.onSelect?.();
    expect(captured.executeDesktopCommand).toHaveBeenCalledExactlyOnceWith(
      DesktopCommandIds.ShowAbout,
    );
  });

  it("Web 和手机远控不显示桌面关于入口", async () => {
    for (const isDesktop of [undefined, false]) {
      expect(await render(isDesktop)).not.toContain("titleBar.menu.help.about");
    }
  });



  it("桌面导出日志复用平台导出及共享提示", async () => {
    await render(true);
    const item = captured.menuItems.find(
      (entry) => entry.label === "titleBar.menu.help.exportLogs",
    );
    expect(item).toBeDefined();
    await item!.onSelect?.();
    expect(captured.exportLogs).toHaveBeenCalledExactlyOnceWith();
    expect(captured.toast).toHaveBeenCalledWith("sidebar.exportLogs.pending", {
      durationMs: Number.POSITIVE_INFINITY,
    });
    expect(captured.dismissToast).toHaveBeenCalledWith(7);
  });

  it("Web 和手机远控不显示本地导出日志入口", async () => {
    for (const isDesktop of [undefined, false]) {
      expect(await render(isDesktop)).not.toContain("titleBar.menu.help.exportLogs");
      expect(captured.exportLogs).not.toHaveBeenCalled();
    }
  });

  it("桌面一条分隔线，导出日志位于桌面组首项，Web 无菜单项", async () => {
    for (const desktop of [true, false]) {
      const html = await render(desktop);
      expect(captured.menuItems.map((item) => item.label)).toEqual(
        desktop
          ? [
              "titleBar.menu.help.exportLogs",
              "workspaceHeader.help.copyDeviceMid",
              "titleBar.menu.help.resourceManager",
              "titleBar.menu.help.about",
            ]
          : [],
      );
      // 漏洞入口缺失时桌面菜单顶部不能残留悬空分隔线。
      expect((html.match(/<hr/g) ?? []).length).toBe(0);
    }
  });

  it("漏洞入口存在时桌面端在帮助项与桌面项之间渲染唯一分隔线", async () => {
    captured.zsrcUrl = "https://security.example.test/report";
    try {
      const html = await render(true);
      expect((html.match(/<hr/g) ?? []).length).toBe(1);
      expect(html.indexOf("workspaceHeader.help.reportVulnerability")).toBeLessThan(
        html.indexOf("<hr"),
      );
      expect(html.indexOf("<hr")).toBeLessThan(html.indexOf("titleBar.menu.help.exportLogs"));
    } finally {
      captured.zsrcUrl = null;
    }
  });

  it("桌面端与 Web 端不再渲染反馈与社群入口", async () => {
    for (const isDesktop of [true, false]) {
      const html = await render(isDesktop);
      for (const id of [
        "workspaceHeader.help.issueReport",
        "workspaceHeader.help.productRequest",
        "workspaceHeader.help.community",
      ]) {
        expect(html).not.toContain(id);
      }
    }
  });
});
