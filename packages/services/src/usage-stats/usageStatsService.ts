import type { AppUsageRequest, AppUsageSnapshot } from "@raspberrycode/shared";
import type { IRaspberryCodeAgentService } from "../raspberrycode-agent/raspberrycodeAgent.js";
import type { IUsageStatsService } from "./usageStats.js";

interface UsageStatsServiceDependencies {
  /** App Usage 经 RaspberryCode Protocol 读取 agent 数据库真实统计。 */
  raspberrycodeAgentService: Pick<IRaspberryCodeAgentService, "getAppUsageStats">;
}

/**
 * 用量统计只保留本地 App Usage。
 *
 * 原 Coding Plan / Start Plan 额度查询依赖上游 BigModel monitor 接口，
 * 与产品中立化目标冲突，已随登录/套餐体系一并移除。
 */
export function createUsageStatsService(
  dependencies: UsageStatsServiceDependencies,
): IUsageStatsService {
  return {
    async getAppUsageSnapshot(request: AppUsageRequest): Promise<AppUsageSnapshot> {
      // App Usage 读取 agent 数据库真实统计（model_usage/turn_usage/tool_usage），
      // 经 RaspberryCode Protocol usage/stats 取回。不再读本地 session JSON 估算。
      return dependencies.raspberrycodeAgentService.getAppUsageStats({
        range: request.range,
        timeZone: request.timeZone,
      });
    },
  };
}
