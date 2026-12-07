/**
 * 按任务授权。
 *
 * 场景：用户默认关闭「允许激活后台窗口」，但当前任务确实需要它。
 * 用户确认后，授权只对**当前任务**生效，任务结束或超时自动失效。
 *
 * 为什么按 `sessionId + turnId` 而不是全局：
 * - 全局授权等于把设置开关改掉，用户下次做别的事也会被影响；
 * - 按任务授权让「这次可以」与「以后都可以」保持区分。
 *
 * 授权入口是内部工具 `grant_authorization`，不在模型面（SDK_METHODS）里。
 * 模型不能给自己授权——那会让默认 0 打扰形同虚设。
 */

export interface TaskAuthorization {
  windowActivation?: boolean;
  windowRestore?: boolean;
  physicalInjection?: boolean;
}

/** 授权有效期。任务结束后由 `clearTaskAuthorization` 清理；超时是兜底。 */
const TTL_MS = 10 * 60 * 1000;

interface GrantEntry {
  authorization: TaskAuthorization;
  expiresAt: number;
}

const grants = new Map<string, GrantEntry>();

function key(sessionId: string, turnId: string | undefined): string {
  return `${sessionId}:${turnId ?? "default"}`;
}

/** 授予当前任务的临时授权。 */
export function grantTaskAuthorization(
  sessionId: string,
  turnId: string | undefined,
  authorization: TaskAuthorization,
): void {
  grants.set(key(sessionId, turnId), {
    authorization,
    expiresAt: Date.now() + TTL_MS,
  });
}

/** 读取当前任务的有效授权。过期即删除。 */
export function getTaskAuthorization(
  sessionId: string,
  turnId: string | undefined,
): TaskAuthorization | undefined {
  const entry = grants.get(key(sessionId, turnId));
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    grants.delete(key(sessionId, turnId));
    return undefined;
  }
  return entry.authorization;
}

/** 清除当前任务的授权。 */
export function clearTaskAuthorization(
  sessionId: string,
  turnId: string | undefined,
): void {
  grants.delete(key(sessionId, turnId));
}

/** 清除会话的全部授权（关闭会话时调用）。 */
export function clearSessionAuthorizations(sessionId: string): void {
  const prefix = `${sessionId}:`;
  for (const grantKey of grants.keys()) {
    if (grantKey.startsWith(prefix)) grants.delete(grantKey);
  }
}
