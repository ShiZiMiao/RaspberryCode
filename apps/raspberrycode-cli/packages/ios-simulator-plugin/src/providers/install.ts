import { brief, ok, run } from "../lib/run.js"
import { preflight } from "./preflight.js"

/**
 * 启动插件时自动补齐 iOS 模拟器环境。
 *
 * 边界：
 * - Xcode 与 iOS Simulator runtime 无法静默安装（App Store、Apple 许可、体积与管理员权限），
 *   只能检测并给出明确指引。
 * - 可选 UI 后端 idb 可以在 macOS 上通过 Homebrew/pip 自动安装。
 * - 非 macOS 直接返回不支持，不做任何下载。
 */

export type EnsureStepStatus = "start" | "done" | "skip" | "error"

export type EnsureStep = {
  step: string
  status: EnsureStepStatus
  detail?: string
}

export type EnsureResult = {
  ok: boolean
  supported: boolean
  alreadyReady: boolean
  steps: EnsureStep[]
  preflight?: Awaited<ReturnType<typeof preflight>>
}

type EnsureOptions = {
  log?: (step: EnsureStep) => void
}

let backgroundRun: Promise<EnsureResult> | undefined
let lastResult: EnsureResult | undefined

export function autoInstallEnabled(): boolean {
  const value = process.env.IOS_SIM_AUTO_INSTALL?.trim().toLowerCase()
  return value !== "0" && value !== "false" && value !== "off"
}

/** 插件启动时调用：只跑一次，失败不抛出，避免影响 MCP 握手。 */
export function ensureEnvironmentInBackground(): void {
  if (!autoInstallEnabled() || backgroundRun) return
  backgroundRun = ensureEnvironment({
    log: (step) => {
      process.stderr.write(`[ios-simulator] ${step.step}: ${step.status}${step.detail ? ` — ${step.detail}` : ""}\n`)
    },
  })
    .then((result) => {
      lastResult = result
      return result
    })
    .catch((error: unknown) => {
      const result: EnsureResult = {
        ok: false,
        supported: process.platform === "darwin",
        alreadyReady: false,
        steps: [{ step: "auto-install", status: "error", detail: String(error) }],
      }
      lastResult = result
      process.stderr.write(`[ios-simulator] auto-install failed: ${String(error)}\n`)
      return result
    })
}

export function environmentInstallState(): { running: boolean; last?: EnsureResult } {
  return { running: Boolean(backgroundRun) && lastResult === undefined, last: lastResult }
}

export async function ensureEnvironment(options: EnsureOptions = {}): Promise<EnsureResult> {
  const steps: EnsureStep[] = []
  const report = (step: string, status: EnsureStepStatus, detail?: string) => {
    const item: EnsureStep = { step, status, ...(detail ? { detail } : {}) }
    steps.push(item)
    options.log?.(item)
  }

  if (process.platform !== "darwin") {
    report("platform", "error", `iOS Simulator requires macOS with full Xcode; current host is ${process.platform}.`)
    return { ok: false, supported: false, alreadyReady: false, steps }
  }

  const before = await preflight()
  if (before.ok) {
    report("preflight", "skip", "environment already ready")
    return { ok: true, supported: true, alreadyReady: true, steps, preflight: before }
  }

  const xcode = before.checks.find((item) => item.name === "xcode-select")
  if (!xcode?.ok) {
    report(
      "xcode",
      "error",
      "Full Xcode is required and cannot be installed silently. Install Xcode from the App Store, open it once, then run: sudo xcode-select -s /Applications/Xcode.app/Contents/Developer",
    )
    return { ok: false, supported: true, alreadyReady: false, steps, preflight: before }
  }

  const runtime = before.checks.find((item) => item.name === "simulator devices")
  if (!runtime?.ok) {
    report(
      "simulator-runtime",
      "error",
      "No iOS Simulator runtime is installed. Open Xcode > Settings > Platforms and install an iOS runtime.",
    )
    return { ok: false, supported: true, alreadyReady: false, steps, preflight: before }
  }

  await ensureIdb(report)

  const after = await preflight()
  report("preflight", after.ok ? "done" : "error", after.ok ? "environment ready" : "environment still incomplete")
  return { ok: after.ok, supported: true, alreadyReady: false, steps, preflight: after }
}

async function ensureIdb(report: (step: string, status: EnsureStepStatus, detail?: string) => void): Promise<void> {
  const existing = await run(["idb", "--version"], { timeout: 5000 })
  if (ok(existing)) {
    report("idb", "skip", existing.stdout.trim())
    return
  }
  const brew = await run(["brew", "--version"], { timeout: 5000 })
  if (!ok(brew)) {
    report("idb", "skip", "Homebrew not found; optional UI backend stays unavailable")
    return
  }
  report("idb", "start", "brew install idb-companion")
  const companion = await run(["brew", "install", "idb-companion"], { timeout: 30 * 60 * 1000 })
  if (!ok(companion)) {
    report("idb", "error", brief(companion, 800))
    return
  }
  report("idb", "start", "pip3 install fb-idb")
  const client = await run(["pip3", "install", "--user", "fb-idb"], { timeout: 10 * 60 * 1000 })
  report("idb", ok(client) ? "done" : "error", ok(client) ? undefined : brief(client, 800))
}
