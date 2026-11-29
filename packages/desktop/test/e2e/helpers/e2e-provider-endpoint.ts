import { requestSecurityEndpointEnv } from "./request-security-edition/index.js";

export function getE2EProviderEndpointEnv(
  specs: readonly string[],
  providerPreset: string,
  httpMode: string,
): Record<string, string> {
  // 普通用例是否切到生产控制面只由官方版本的请求安全校验实现决定（开源版为空），
  // 公共 helper 不再复制 preset 判断，避免两处规则漂移。
  return requestSecurityEndpointEnv(providerPreset, httpMode);
}

export function shouldUseProductionE2EProviderEndpoint(
  specs: readonly string[],
  providerPreset: string,
  httpMode: string,
): boolean {
  return Object.keys(getE2EProviderEndpointEnv(specs, providerPreset, httpMode)).length > 0;
}
