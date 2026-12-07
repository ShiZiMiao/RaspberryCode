/**
 * 多 Agent 控制器租约。
 *
 * 目标：同一时间只有一个会话能改变电脑。两个任务同时注入输入时，
 * 用户会看到鼠标被来回抢；租约让后来的会话得到 `controller_busy`，
 * 而不是与先来的会话交错执行。
 *
 * 为什么用文件锁而不是进程内变量：每窗口一个 Local Host 意味着
 * 两个窗口可能在不同进程里。文件锁是跨进程、无额外依赖的最小方案。
 *
 * 失败时**放行**（fail-open）：锁文件创建不了（只读临时目录、权限问题）
 * 不应让整个电脑控制不可用。并发风险由「同一时间只有一个动作」的
 * 短租约窗口兜底——每次动作前后 acquire/release，而不是长期持有。
 */

import { closeSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface ControllerLease {
  pid: number;
  sessionId: string;
  acquiredAt: number;
}

export interface ControllerStatus {
  holder: string | null;
  pid: number | null;
  since: number | null;
}

/** 租约超过该时长视为残留（动作不会持续这么久）。 */
const STALE_AFTER_MS = 10 * 60 * 1000;

function leasePath(): string {
  const override = process.env.RASPBERRYCODE_CUA_CONTROLLER_LOCK?.trim();
  return override || join(tmpdir(), "raspberrycode-cua-controller.lock");
}

function readLease(): ControllerLease | undefined {
  try {
    const parsed = JSON.parse(readFileSync(leasePath(), "utf8")) as Partial<ControllerLease>;
    if (typeof parsed.pid !== "number" || typeof parsed.sessionId !== "string") {
      return undefined;
    }
    return {
      pid: parsed.pid,
      sessionId: parsed.sessionId,
      acquiredAt: typeof parsed.acquiredAt === "number" ? parsed.acquiredAt : 0,
    };
  } catch {
    return undefined;
  }
}

function isProcessAlive(pid: number): boolean {
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function isStale(lease: ControllerLease): boolean {
  if (!isProcessAlive(lease.pid)) return true;
  return lease.acquiredAt > 0 && Date.now() - lease.acquiredAt > STALE_AFTER_MS;
}

function writeLease(sessionId: string): void {
  writeFileSync(
    leasePath(),
    JSON.stringify({
      pid: process.pid,
      sessionId,
      acquiredAt: Date.now(),
    } satisfies ControllerLease),
  );
}

export type AcquireResult = { ok: true } | { ok: false; holder: string };

/**
 * 尝试取得控制器租约。
 *
 * 同一会话重入直接成功（刷新时间）；其他会话持有且未过期时返回 holder。
 */
export function acquireController(sessionId: string): AcquireResult {
  const path = leasePath();

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(path, "wx");
      try {
        writeFileSync(
          fd,
          JSON.stringify({
            pid: process.pid,
            sessionId,
            acquiredAt: Date.now(),
          } satisfies ControllerLease),
        );
      } finally {
        closeSync(fd);
      }
      return { ok: true };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        // 锁文件不可写：放行，避免整个功能不可用。
        return { ok: true };
      }

      const lease = readLease();
      if (!lease) {
        // 文件损坏：清掉重试。
        try {
          unlinkSync(path);
        } catch {
          // 已被其他进程清理
        }
        continue;
      }
      if (lease.sessionId === sessionId) {
        try {
          writeLease(sessionId);
        } catch {
          // 刷新失败不影响本会话继续
        }
        return { ok: true };
      }
      if (isStale(lease)) {
        try {
          unlinkSync(path);
        } catch {
          // 已被其他进程清理
        }
        continue;
      }
      return { ok: false, holder: lease.sessionId };
    }
  }

  // 两次都撞到损坏/残留文件：放行，不让锁成为单点故障。
  return { ok: true };
}

/** 释放租约。只释放自己持有的。 */
export function releaseController(sessionId: string): void {
  const lease = readLease();
  if (!lease || lease.sessionId !== sessionId) return;
  try {
    unlinkSync(leasePath());
  } catch {
    // 已被清理
  }
}

/** 读取当前控制器状态。过期租约视为空。 */
export function controllerStatus(): ControllerStatus {
  const lease = readLease();
  if (!lease || isStale(lease)) {
    return { holder: null, pid: null, since: null };
  }
  return {
    holder: lease.sessionId,
    pid: lease.pid,
    since: lease.acquiredAt || null,
  };
}

/** 强制接管控制器租约。 */
export function takeoverController(sessionId: string): ControllerStatus {
  try {
    writeLease(sessionId);
  } catch {
    // 写不了锁文件时返回当前状态，调用方能看到没有接管成功
  }
  return controllerStatus();
}
