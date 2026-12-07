/**
 * 控制会话的停止信号与循环上限。
 *
 * 为什么需要：模型可能陷入「观察 → 动作 → 没变化 → 再动作」的循环。
 * 没有上限时，用户只能看着鼠标被反复抢占。这里提供两道闸：
 * - 停止信号：用户/宿主调用 `stop_computer_control` 后，本会话不再执行动作；
 * - 循环上限：单个 turn 的动作数或时长超限后自动停止。
 *
 * 状态按 `sessionId + turnId` 归属：停止信号按会话生效（用户要停就全停），
 * 计数按 turn 生效（新任务重新计数）。
 */

/** 单个 turn 允许的最大动作数。 */
export const MAX_STEPS_PER_TURN = 100;

/** 单个 turn 允许的最长持续时间。 */
export const MAX_TURN_DURATION_MS = 10 * 60 * 1000;

/**
 * 停止信号：sessionId → 发起停止的 turnId。
 *
 * 只作用于发起停止的那个 turn：用户点「停止」后，当前任务立刻停；
 * 同一会话里新开的任务不应被上一次的停止信号误伤。
 */
const stoppedSessions = new Map<string, string | undefined>();

interface TurnCounter {
  count: number;
  startedAt: number;
}

const turnCounters = new Map<string, TurnCounter>();

function turnKey(sessionId: string, turnId: string | undefined): string {
  return `${sessionId}:${turnId ?? "default"}`;
}

/** 请求停止某个会话的电脑控制。 */
export function requestStop(sessionId: string, turnId?: string): void {
  stoppedSessions.set(sessionId, turnId);
}

/**
 * 该会话的当前 turn 是否已被停止。
 *
 * 停止信号只作用于发起停止的 turn；新 turn 自动恢复。
 */
export function isStopped(sessionId: string, turnId?: string): boolean {
  if (!stoppedSessions.has(sessionId)) return false;
  const stoppedTurn = stoppedSessions.get(sessionId);
  return stoppedTurn === undefined || stoppedTurn === turnId;
}

/** 清除停止信号（新任务开始时由宿主调用）。 */
export function clearStop(sessionId: string): void {
  stoppedSessions.delete(sessionId);
}

export type StepLimitResult =
  | { allowed: true }
  | { allowed: false; reason: "max_steps" | "max_duration" };

/**
 * 记录一次动作并检查上限。
 *
 * 只对会改变 UI 的动作调用；观察类不计入，否则「多看几眼」也会触发上限。
 */
export function recordStep(
  sessionId: string,
  turnId: string | undefined,
): StepLimitResult {
  const key = turnKey(sessionId, turnId);
  const now = Date.now();
  const counter = turnCounters.get(key) ?? { count: 0, startedAt: now };

  if (now - counter.startedAt > MAX_TURN_DURATION_MS) {
    return { allowed: false, reason: "max_duration" };
  }
  if (counter.count >= MAX_STEPS_PER_TURN) {
    return { allowed: false, reason: "max_steps" };
  }

  counter.count += 1;
  turnCounters.set(key, counter);
  return { allowed: true };
}

/** 清除单个 turn 的计数。 */
export function clearTurn(sessionId: string, turnId: string | undefined): void {
  turnCounters.delete(turnKey(sessionId, turnId));
}

/** 清除会话的全部状态（关闭会话时调用）。 */
export function clearSession(sessionId: string): void {
  stoppedSessions.delete(sessionId);
  const prefix = `${sessionId}:`;
  for (const key of turnCounters.keys()) {
    if (key.startsWith(prefix)) turnCounters.delete(key);
  }
}
