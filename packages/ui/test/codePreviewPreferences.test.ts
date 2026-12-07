// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IBroadcastService } from "@raspberrycode/services";
import {
  CODE_PREVIEW_THEME_OPTIONS,
  getCodePreviewThemeOptions,
  isDarkCodePreviewTheme,
  normalizeCodePreviewSettings,
  normalizeCodePreviewTheme,
} from "@/lib/codePreviewPreferences.js";
import { createRaspberryCodeStore } from "@/store/index.js";

function createBroadcastService(): IBroadcastService {
  return {
    send: vi.fn(async () => {}),
    acquireClaim: async () => ({ status: "unavailable" }),
    commitClaim: async () => {},
    releaseClaim: async () => {},
    tryClaim: async () => false,
    onMessage: () => ({ dispose: () => {} }),
  };
}

describe("getCodePreviewThemeOptions", () => {
  it("浅色选择器只提供浅色主题", () => {
    const options = getCodePreviewThemeOptions("light");
    expect(options.length).toBeGreaterThan(0);
    expect(options.every((option) => !isDarkCodePreviewTheme(option.value))).toBe(true);
    expect(options.map((option) => option.value)).toContain("github-light");
    expect(options.map((option) => option.value)).not.toContain("github-dark");
  });

  it("深色选择器只提供深色主题", () => {
    const options = getCodePreviewThemeOptions("dark");
    expect(options.length).toBeGreaterThan(0);
    expect(options.every((option) => isDarkCodePreviewTheme(option.value))).toBe(true);
    expect(options.map((option) => option.value)).toContain("github-dark");
    expect(options.map((option) => option.value)).not.toContain("github-light");
  });

  it("两个选择器合起来覆盖全部主题，不重不漏", () => {
    const light = getCodePreviewThemeOptions("light").map((option) => option.value);
    const dark = getCodePreviewThemeOptions("dark").map((option) => option.value);
    expect([...light, ...dark].sort()).toEqual(
      CODE_PREVIEW_THEME_OPTIONS.map((option) => option.value).sort(),
    );
  });
});

describe("normalizeCodePreviewTheme", () => {
  it("模式匹配时保留用户选择", () => {
    expect(normalizeCodePreviewTheme("light", "vitesse-light")).toBe("vitesse-light");
    expect(normalizeCodePreviewTheme("dark", "vitesse-dark")).toBe("vitesse-dark");
  });

  it("深色模式选了浅色主题时回落到默认深色主题", () => {
    expect(normalizeCodePreviewTheme("dark", "github-light")).toBe("github-dark");
  });

  it("浅色模式选了深色主题时回落到默认浅色主题", () => {
    expect(normalizeCodePreviewTheme("light", "github-dark")).toBe("github-light");
  });

  it("未知主题回落到对应模式的默认值", () => {
    expect(normalizeCodePreviewTheme("light", "unknown-theme")).toBe("github-light");
    expect(normalizeCodePreviewTheme("dark", "unknown-theme")).toBe("github-dark");
  });
});

describe("normalizeCodePreviewSettings", () => {
  it("把存量错配主题归一到模式默认值", () => {
    const settings = normalizeCodePreviewSettings({
      lightTheme: "github-dark",
      darkTheme: "github-light",
      fontSizePx: 99,
    });
    expect(settings.lightTheme).toBe("github-light");
    expect(settings.darkTheme).toBe("github-dark");
    expect(settings.fontSizePx).toBe(20);
  });

  it("保留合法主题与其余设置", () => {
    const settings = normalizeCodePreviewSettings({
      lightTheme: "vitesse-light",
      darkTheme: "vitesse-dark",
      showLineNumbers: false,
      wrapLongLines: true,
      fontSizePx: 14,
    });
    expect(settings).toMatchObject({
      lightTheme: "vitesse-light",
      darkTheme: "vitesse-dark",
      showLineNumbers: false,
      wrapLongLines: true,
      fontSizePx: 14,
    });
  });
});

describe("store 代码主题存量值归一", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })),
    );
  });

  it("已保存的 GitHub Light 深色主题在加载时回落到 GitHub Dark", () => {
    localStorage.setItem(
      "raspberrycode-code-preview-settings",
      JSON.stringify({ lightTheme: "github-light", darkTheme: "github-light" }),
    );
    const store = createRaspberryCodeStore(createBroadcastService());
    expect(store.getState().codePreviewSettings.lightTheme).toBe("github-light");
    expect(store.getState().codePreviewSettings.darkTheme).toBe("github-dark");
  });

  it("运行时写入错配主题也会被归一", () => {
    const store = createRaspberryCodeStore(createBroadcastService());
    store.getState().setCodePreviewSettings({ darkTheme: "github-light" });
    expect(store.getState().codePreviewSettings.darkTheme).toBe("github-dark");
    expect(
      JSON.parse(localStorage.getItem("raspberrycode-code-preview-settings") ?? "{}").darkTheme,
    ).toBe("github-dark");
  });
});
