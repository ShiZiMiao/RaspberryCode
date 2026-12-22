import type { ProviderConfigObject } from "@raspberrycode/provider";
import {
  Bot,
  Box,
  Brain,
  Cloud,
  Code,
  Compass,
  Cpu,
  Database,
  Flame,
  Gem,
  Globe,
  Heart,
  Layers,
  Leaf,
  Moon,
  PackageIcon,
  Puzzle,
  Rocket,
  Shield,
  Sparkles,
  Star,
  Sun,
  Terminal,
  WandSparkles,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/components/lib/utils.js";
import { useRaspberryCodeStoreWithDefault } from "@/store/StoreProvider.js";
import { resolveTheme, type ResolvedTheme } from "@/useTheme.js";
import alibabaModelStudioLogo from "@/assets/provider-icons/model-provider-alibaba-cloud.png";
import anthropicLogo from "@/assets/provider-icons/model-provider-anthropic.png";
import bigModelLogo from "@/assets/provider-icons/logo-bigmodel.svg";
import deepSeekLogo from "@/assets/provider-icons/model-provider-deepseek.png";
import miniMaxLogo from "@/assets/provider-icons/model-provider-minimax.png";
import moonshotKimiLogo from "@/assets/provider-icons/model-provider-moonshot-kimi.png";
import openAiLogo from "@/assets/provider-icons/model-provider-openai.png";
import xAiLogo from "@/assets/provider-icons/model-provider-xai.png";
import xiaomiMimoLogo from "@/assets/provider-icons/model-provider-xiaomi-mimo.png";
import startPlanLogo from "@/assets/provider-icons/model-provider-start-plan.png";
import zaiLogo from "@/assets/provider-icons/model-provider-zai-app.png";
import openrouterLight from "@/assets/provider-icons/model-provider-openrouter-light.svg";
import openrouterDark from "@/assets/provider-icons/model-provider-openrouter-dark.svg";
import opencodeLight from "@/assets/provider-icons/model-provider-opencode-light.svg";
import opencodeDark from "@/assets/provider-icons/model-provider-opencode-dark.svg";
import volcengineLogo from "@/assets/provider-icons/model-provider-volcengine.png";
import stepfunLogo from "@/assets/provider-icons/model-provider-stepfun.png";
import siliconflowLogo from "@/assets/provider-icons/model-provider-siliconflow.png";
import tencentCloudLogo from "@/assets/provider-icons/model-provider-tencent-cloud.png";

type ProviderLogoRef = NonNullable<ProviderConfigObject["logo"]>;

interface BuiltinProviderLogoAsset {
  readonly light: string;
  readonly dark?: string;
}

// 这里只负责把 Config 中的资源 key 解析为打包素材；禁止加入 Provider ID、名称或排序逻辑。
const BUILTIN_PROVIDER_LOGO_ASSETS: Readonly<Record<string, BuiltinProviderLogoAsset>> = {
  // 用户指定 Dock 应用图标；同名旧 SVG 带灰色描边，不能当作同一素材复用。
  zai: { light: zaiLogo },
  bigmodel: { light: bigModelLogo },
  "start-plan": { light: startPlanLogo },
  "moonshot-kimi": { light: moonshotKimiLogo },
  minimax: { light: miniMaxLogo },
  deepseek: { light: deepSeekLogo },
  "alibaba-model-studio": { light: alibabaModelStudioLogo },
  "xiaomi-mimo": { light: xiaomiMimoLogo },
  openai: { light: openAiLogo },
  anthropic: { light: anthropicLogo },
  xai: { light: xAiLogo },
  openrouter: { light: openrouterLight, dark: openrouterDark },
  opencode: { light: opencodeLight, dark: opencodeDark },
  "tencent-cloud": { light: tencentCloudLogo },
  volcengine: { light: volcengineLogo },
  stepfun: { light: stepfunLogo },
  siliconflow: { light: siliconflowLogo },
};

export const BUILTIN_PROVIDER_LOGO_KEYS = Object.keys(BUILTIN_PROVIDER_LOGO_ASSETS);

export interface ProviderIconOption {
  readonly key: string;
  readonly Icon: LucideIcon;
}

// 通用图标库只负责展示 key 到图标的映射；未知 key 回退通用 Package 图标。
export const PROVIDER_ICON_LIBRARY: readonly ProviderIconOption[] = [
  { key: "bot", Icon: Bot },
  { key: "sparkles", Icon: Sparkles },
  { key: "brain", Icon: Brain },
  { key: "cpu", Icon: Cpu },
  { key: "cloud", Icon: Cloud },
  { key: "zap", Icon: Zap },
  { key: "rocket", Icon: Rocket },
  { key: "star", Icon: Star },
  { key: "globe", Icon: Globe },
  { key: "shield", Icon: Shield },
  { key: "code", Icon: Code },
  { key: "database", Icon: Database },
  { key: "layers", Icon: Layers },
  { key: "box", Icon: Box },
  { key: "terminal", Icon: Terminal },
  { key: "wand", Icon: WandSparkles },
  { key: "flame", Icon: Flame },
  { key: "leaf", Icon: Leaf },
  { key: "moon", Icon: Moon },
  { key: "sun", Icon: Sun },
  { key: "heart", Icon: Heart },
  { key: "gem", Icon: Gem },
  { key: "compass", Icon: Compass },
  { key: "puzzle", Icon: Puzzle },
];

const PROVIDER_ICON_BY_KEY = new Map(
  PROVIDER_ICON_LIBRARY.map((option) => [option.key, option.Icon]),
);

export function resolveProviderIcon(key: string): LucideIcon | null {
  return PROVIDER_ICON_BY_KEY.get(key) ?? null;
}

export function resolveBuiltinProviderLogoAsset(
  logo: ProviderLogoRef | null | undefined,
  theme: ResolvedTheme,
): string | null {
  if (logo?.type !== "builtin") {
    return null;
  }
  const asset = BUILTIN_PROVIDER_LOGO_ASSETS[logo.key];
  return asset ? (theme === "dark" ? (asset.dark ?? asset.light) : asset.light) : null;
}

export function resolveProviderLogoSource(
  logo: ProviderLogoRef | null | undefined,
  theme: ResolvedTheme,
): string | null {
  if (!logo) return null;
  if (logo.type === "builtin") return resolveBuiltinProviderLogoAsset(logo, theme);
  if (logo.type === "url") return logo.url;
  if (logo.type === "data") return logo.dataUrl;
  return null;
}

function resolveProviderLogoKey(logo: ProviderLogoRef | null | undefined): string {
  if (!logo) return "";
  switch (logo.type) {
    case "builtin":
    case "icon":
      return `${logo.type}:${logo.key}`;
    case "url":
      return `url:${logo.url}`;
    case "data":
      return `data:${logo.dataUrl.length}:${logo.dataUrl.slice(0, 32)}:${logo.dataUrl.slice(-32)}`;
  }
}

export function ProviderLogo({
  logo,
  className,
}: {
  logo?: ProviderLogoRef | null;
  className?: string;
}) {
  const theme = useRaspberryCodeStoreWithDefault((state) => state.theme, "dark");
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const logoKey = resolveProviderLogoKey(logo);
  useEffect(() => {
    setFailedSrc(null);
  }, [logoKey]);
  if (logo?.type === "icon") {
    const Icon = resolveProviderIcon(logo.key);
    if (Icon) {
      return <Icon className={cn("shrink-0", className)} aria-hidden="true" />;
    }
    return <PackageIcon className={cn("shrink-0", className)} aria-hidden="true" />;
  }
  const src = resolveProviderLogoSource(logo, resolveTheme(theme));
  if (!src || failedSrc === src) {
    return <PackageIcon className={cn("shrink-0", className)} aria-hidden="true" />;
  }
  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      className={cn("shrink-0 object-contain", className)}
      onError={() => setFailedSrc(src)}
    />
  );
}
