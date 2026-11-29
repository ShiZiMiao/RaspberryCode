import type { AppUsageRequest, AppUsageSnapshot } from "@raspberrycode/shared";
import { ServiceChannels } from "@raspberrycode/shared";
import { createServiceDescriptor } from "../descriptors.js";

/**
 * 用量统计只保留本地 App Usage（agent 数据库真实统计）。
 *
 * 原 Coding Plan / Start Plan 额度查询依赖上游 BigModel monitor 接口，
 * 与产品中立化目标冲突，已随登录/套餐体系一并移除。
 */
export interface IUsageStatsService {
  getAppUsageSnapshot(request: AppUsageRequest): Promise<AppUsageSnapshot>;
}

export const IUsageStatsService = createServiceDescriptor<IUsageStatsService>(
  ServiceChannels.UsageStats,
);
