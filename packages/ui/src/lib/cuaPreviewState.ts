/**
 * 独立桌面预览的最近一次 CUA 操作状态。
 *
 * 预览标签页由操作状态事件触发打开；标签页挂载时事件已经过去，
 * 因此用模块级缓存保存最近一次状态，供组件初始化时读取。
 * 只保存展示投影，不承接业务状态。
 */

import type { HostCuaOperationStateResponse } from "@raspberrycode/shared";

const latestByWorkspace = new Map<string, HostCuaOperationStateResponse>();

function workspaceKeyOf(event: HostCuaOperationStateResponse): string {
  return event.workspaceIdentity?.trim() || event.workspacePath;
}

export function recordCuaOperationState(event: HostCuaOperationStateResponse): void {
  latestByWorkspace.set(workspaceKeyOf(event), event);
}

export function getLatestCuaOperationState(
  workspaceKey: string,
): HostCuaOperationStateResponse | null {
  return latestByWorkspace.get(workspaceKey) ?? null;
}

export function clearCuaOperationStateForTest(): void {
  latestByWorkspace.clear();
}
