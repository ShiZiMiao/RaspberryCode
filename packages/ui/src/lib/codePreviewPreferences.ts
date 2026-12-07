import type { BundledTheme } from "shiki";
import {
  DEFAULT_CODE_PREVIEW_SETTINGS,
  type CodePreviewSettings,
} from "@/lib/codePreviewSettings.js";

interface CodePreviewThemeOption {
  value: BundledTheme;
  label: string;
}

export const CODE_PREVIEW_THEME_OPTIONS: CodePreviewThemeOption[] = [
  { value: "github-light", label: "GitHub Light" },
  { value: "github-dark", label: "GitHub Dark" },
  { value: "vitesse-light", label: "Vitesse Light" },
  { value: "vitesse-dark", label: "Vitesse Dark" },
  { value: "min-light", label: "Minimal Light" },
  { value: "min-dark", label: "Minimal Dark" },
  { value: "github-light-high-contrast", label: "GitHub HC Light" },
  { value: "github-dark-high-contrast", label: "GitHub HC Dark" },
  { value: "catppuccin-latte", label: "Catppuccin Latte" },
  { value: "catppuccin-mocha", label: "Catppuccin Mocha" },
];

const DARK_CODE_PREVIEW_THEMES: readonly BundledTheme[] = [
  "github-dark",
  "vitesse-dark",
  "min-dark",
  "github-dark-high-contrast",
  "catppuccin-mocha",
];

export function isDarkCodePreviewTheme(theme: BundledTheme): boolean {
  // 代码主题的明暗语义必须跟随设置页支持的显式选项，不能用主题名正则猜测。
  return DARK_CODE_PREVIEW_THEMES.includes(theme);
}

/**
 * 设置页按界面模式过滤代码主题：浅色选择器只列浅色主题，深色选择器只列深色主题。
 * 否则用户可以把 GitHub Light 选成深色代码主题，深色卡片上会出现深色文字不可读。
 */
export function getCodePreviewThemeOptions(mode: "light" | "dark"): CodePreviewThemeOption[] {
  return CODE_PREVIEW_THEME_OPTIONS.filter((option) =>
    mode === "dark" ? isDarkCodePreviewTheme(option.value) : !isDarkCodePreviewTheme(option.value),
  );
}

function isKnownCodePreviewTheme(theme: unknown): theme is BundledTheme {
  return (
    typeof theme === "string" &&
    CODE_PREVIEW_THEME_OPTIONS.some((option) => option.value === theme)
  );
}

/**
 * 把存量设置归一到与模式匹配的主题。
 * 旧版本允许浅色/深色选择器共用完整主题列表，已保存的 GitHub Light 深色主题
 * 会让代码块在深色卡片上不可读；加载时回落到该模式的默认主题。
 */
export function normalizeCodePreviewTheme(mode: "light" | "dark", theme: unknown): BundledTheme {
  const fallback =
    mode === "dark"
      ? DEFAULT_CODE_PREVIEW_SETTINGS.darkTheme
      : DEFAULT_CODE_PREVIEW_SETTINGS.lightTheme;
  if (!isKnownCodePreviewTheme(theme)) {
    return fallback;
  }

  return (mode === "dark") === isDarkCodePreviewTheme(theme) ? theme : fallback;
}

export function normalizeCodePreviewSettings(
  settings: Partial<CodePreviewSettings>,
): CodePreviewSettings {
  return {
    ...DEFAULT_CODE_PREVIEW_SETTINGS,
    ...settings,
    lightTheme: normalizeCodePreviewTheme("light", settings.lightTheme),
    darkTheme: normalizeCodePreviewTheme("dark", settings.darkTheme),
    fontSizePx:
      typeof settings.fontSizePx === "number"
        ? Math.min(20, Math.max(12, Math.round(settings.fontSizePx)))
        : DEFAULT_CODE_PREVIEW_SETTINGS.fontSizePx,
  };
}

export const SETTINGS_PREVIEW_CODE = `const themePreview: ThemeConfig = {
  surface: "sidebar",
  accent: "#339CFF",
  contrast: 45,
};`;

export function getCodePreviewTheme(
  mode: "light" | "dark",
  settings: CodePreviewSettings,
): BundledTheme {
  return mode === "dark" ? settings.darkTheme : settings.lightTheme;
}
