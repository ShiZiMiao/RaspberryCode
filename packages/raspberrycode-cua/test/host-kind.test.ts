import { describe, expect, it } from "vitest";
import { hostKindOf } from "../src/helper/host-kind.ts";

describe("宿主分类", () => {
  it("识别 chromium", () => {
    expect(hostKindOf("Chrome", "Chrome_WidgetWin_1")).toBe("chromium");
    expect(hostKindOf("Chromium", "")).toBe("chromium");
  });

  it("识别 winui3", () => {
    expect(hostKindOf("WinUI", "Microsoft.UI.Content.DesktopChildSiteBridge")).toBe(
      "winui3",
    );
  });

  it("识别 wpf", () => {
    expect(hostKindOf("WPF", "HwndWrapper[App;;abc]")).toBe("wpf");
  });

  it("识别 qt", () => {
    expect(hostKindOf("Qt", "Qt5152QWindowIcon")).toBe("qt");
  });

  it("识别 vcl", () => {
    expect(hostKindOf("Win32", "TForm1")).toBe("vcl");
  });

  it("默认 win32 / unknown", () => {
    expect(hostKindOf("Win32", "Notepad")).toBe("win32");
    expect(hostKindOf(undefined, undefined)).toBe("unknown");
  });
});
