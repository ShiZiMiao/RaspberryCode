import type {
  RequestVerificationConfig,
  RaspberryCodeModelContextBudgetStrategy,
  ForceUpdateConfig,
  DynamicWorkflowClientConfig,
} from "@raspberrycode/shared";
import { ServiceChannels } from "@raspberrycode/shared";
import { createServiceDescriptor } from "../descriptors.js";

export interface IPlatformClientConfigService {
  /**
   * 动态工作流灰度快照：远端 `configs.dynamicWorkflow.mode`
   * 与本地覆盖折叠后的结果；forceRefresh 绕过 1h 快照缓存。请求失败 fail-closed（disabled/default）。
   */
  getDynamicWorkflowClientConfig(options?: {
    forceRefresh?: boolean;
  }): Promise<DynamicWorkflowClientConfig>;
  /** 兼容接口：固定返回 preflight-v1，不读取远端配置或缓存。 */
  getModelContextBudgetStrategy(): Promise<RaspberryCodeModelContextBudgetStrategy>;
  getRequestVerificationConfig(): Promise<RequestVerificationConfig | null>;
  getForceUpdateConfig(): Promise<ForceUpdateConfig | null>;
}

export const IPlatformClientConfigService =
  createServiceDescriptor<IPlatformClientConfigService>(ServiceChannels.PlatformClientConfig);
