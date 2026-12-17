import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

/**
 * 桌面构建期可选能力的唯一解析入口：ARMS RUM 上报、事件上报、自动更新。
 * 优先级：构建进程环境变量 > config/private/build-defaults.json（仅内部仓库存在）> 关闭。
 * 规则见 docs/desktop/build-time-optional-capabilities.md。
 */
export const PRIVATE_BUILD_DEFAULTS_PATH = resolve(
  import.meta.dirname,
  "../config/private/build-defaults.json",
);

async function readPrivateDefaults(path) {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`构建期私有默认配置必须是 JSON 对象：${path}`);
    }
    return parsed;
  } catch (error) {
    if (error?.code === "ENOENT") return {};
    throw error;
  }
}

function pickValue(env, defaults, key) {
  // 环境变量显式设置（包括空字符串）时优先，空字符串表示关闭该项能力
  if (typeof env[key] === "string") return env[key].trim();
  const value = defaults[key];
  return typeof value === "string" ? value.trim() : "";
}

export async function resolveBuildTimeConfig(
  env = process.env,
  { defaultsPath = PRIVATE_BUILD_DEFAULTS_PATH } = {},
) {
  const defaults = await readPrivateDefaults(defaultsPath);
  return {
    armsRumEndpoint: pickValue(env, defaults, "RASPBERRYCODE_ARMS_RUM_ENDPOINT"),
    telemetryReportEndpoint: pickValue(env, defaults, "RASPBERRYCODE_TELEMETRY_REPORT_ENDPOINT"),
    // 分享服务设备注册的 bootstrap token；只用于首次注册设备，不直接用于分享 API。
    shareRegistrationToken: pickValue(env, defaults, "RASPBERRYCODE_SHARE_REGISTRATION_TOKEN"),
  };
}

export function createBuildTimeConfigDefines(config) {
  return {
    __RASPBERRYCODE_ARMS_RUM_ENDPOINT__: JSON.stringify(config.armsRumEndpoint),
    __RASPBERRYCODE_TELEMETRY_REPORT_ENDPOINT__: JSON.stringify(config.telemetryReportEndpoint),
    __RASPBERRYCODE_SHARE_REGISTRATION_TOKEN__: JSON.stringify(config.shareRegistrationToken),
  };
}

/**
 * 校验 host 产物是否带上了构建期分享注册 token。
 *
 * 0.3.2 事故：构建机既没有环境变量也没有私有默认配置，define 被折叠成空字符串，
 * 但发布门禁只扫 out/main，没人发现 host 产物里的远控能力整体不可用。
 * release-gate 用本函数同时判定「配置非空」与「产物真的带上了该值」。
 */
export function checkShareRegistrationTokenInHostBundle(hostBundle, shareRegistrationToken) {
  const expected = shareRegistrationToken?.trim();
  if (!expected) return { ok: false, reason: "missing-config" };
  if (!hostBundle.includes(expected)) return { ok: false, reason: "missing-in-bundle" };
  return { ok: true, reason: "ok" };
}
