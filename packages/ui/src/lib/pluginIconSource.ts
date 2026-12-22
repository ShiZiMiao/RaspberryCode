import androidEmulatorIconUrl from "@/assets/plugin-icons/android-emulator.svg";
import browserUseIconUrl from "@/assets/plugin-icons/browser-use.png";
import computerUseIconUrl from "@/assets/plugin-icons/raspberrycode-cua.png";
import designIconUrl from "@/assets/plugin-icons/design.png";
import documentsIconUrl from "@/assets/plugin-icons/documents.png";
import iosSimulatorIconUrl from "@/assets/plugin-icons/ios-simulator.svg";
import pdfIconUrl from "@/assets/plugin-icons/pdf.png";
import pluginCreatorIconUrl from "@/assets/plugin-icons/plugin-creator.png";
import presentationsIconUrl from "@/assets/plugin-icons/presentations.png";
import raspberrycodeGuideIconUrl from "@/assets/plugin-icons/raspberrycode-guide.svg";
import skillCreatorIconUrl from "@/assets/plugin-icons/skill-creator.png";
import spreadsheetsIconUrl from "@/assets/plugin-icons/spreadsheets.png";
import visualizeIconUrl from "@/assets/plugin-icons/visualize.png";
import { isTrustedImageUrl } from "@/lib/trustedImageUrl.js";

const OFFICIAL_PLUGIN_ICON_BY_ID: Readonly<Record<string, string>> = {
  "android-emulator@raspberrycode-plugins-official": androidEmulatorIconUrl,
  "browser-use@raspberrycode-plugins-official": browserUseIconUrl,
  // computer-use 复用已发布的 raspberrycode-cua 图形：插件标识改名后 CDN 目录仍保留原名。
  "computer-use@raspberrycode-plugins-official": computerUseIconUrl,
  "design@raspberrycode-plugins-official": designIconUrl,
  "documents@raspberrycode-plugins-official": documentsIconUrl,
  "ios-simulator@raspberrycode-plugins-official": iosSimulatorIconUrl,
  "pdf@raspberrycode-plugins-official": pdfIconUrl,
  "plugin-creator@raspberrycode-plugins-official": pluginCreatorIconUrl,
  "presentations@raspberrycode-plugins-official": presentationsIconUrl,
  "raspberrycode-guide@raspberrycode-plugins-official": raspberrycodeGuideIconUrl,
  "skill-creator@raspberrycode-plugins-official": skillCreatorIconUrl,
  "spreadsheets@raspberrycode-plugins-official": spreadsheetsIconUrl,
  "visualize@raspberrycode-plugins-official": visualizeIconUrl,
};

const TRUSTED_BUNDLED_PLUGIN_ICONS = new Set(Object.values(OFFICIAL_PLUGIN_ICON_BY_ID));

/** 按完整身份解析客户端自有图标，避免商店、候选和消息各自维护不同例外。 */
export function resolvePluginIconSource(
  pluginId: string | undefined,
  icon?: string,
): string | undefined {
  if (pluginId) {
    const bundledIcon = OFFICIAL_PLUGIN_ICON_BY_ID[pluginId];
    if (bundledIcon) return bundledIcon;
  }
  return isTrustedImageUrl(icon) ? icon : undefined;
}

/** Session 投影已完成身份匹配；仅放行固定打包资源，不放宽任意本地 URL。 */
export function isTrustedPluginIconSource(icon: string | undefined): icon is string {
  return Boolean(icon && TRUSTED_BUNDLED_PLUGIN_ICONS.has(icon)) || isTrustedImageUrl(icon);
}
