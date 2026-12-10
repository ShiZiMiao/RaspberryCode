import { z } from "zod";
import { RASPBERRYCODE_VERSION } from "../version.js";

declare const __RASPBERRYCODE_MIN_COMPATIBLE_VERSION__: string;

export const RASPBERRYCODE_MIN_COMPATIBLE_VERSION =
  typeof __RASPBERRYCODE_MIN_COMPATIBLE_VERSION__ !== "undefined"
    ? __RASPBERRYCODE_MIN_COMPATIBLE_VERSION__
    : RASPBERRYCODE_VERSION;

/**
 * 远端服务支持设备卡停止 / 重启合同（`raspberrycode stop --wait` 等，RDLC-01）的首个版本，桌面端据此做版本门禁。
 * 本仓库使用 `0.x` 版本方案（见 docs/versioning.md），取首个包含本合同的正式版 0.2.0（同步上游 ZCode v3.17.2）。
 *
 * Bug 原因：常量曾沿用上游 ZCode 的 3.17.0，而本仓库远端服务上报 0.x（如 0.3.1），
 * 0.3.1 < 3.17.0 使所有远端都被判定为低于门禁，设备卡「停止 / 重启远端服务」始终禁用并提示更新。
 * 本仓库远端统一安装在 `~/.raspberrycode/server`，不存在上游旧远端，无需兼容上游版本号。
 */
export const SOURCE_SERVER_LIFECYCLE_CONTROL_MIN_VERSION = "0.2.0";

export const compatibilityManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    productVersion: z.string().trim().min(1),
    minCompatibleVersion: z.string().trim().min(1),
  })
  .strict();

export type CompatibilityManifest = z.infer<typeof compatibilityManifestSchema>;

export function createCompatibilityManifest(
  productVersion = RASPBERRYCODE_VERSION,
  minCompatibleVersion = RASPBERRYCODE_MIN_COMPATIBLE_VERSION,
): CompatibilityManifest {
  return compatibilityManifestSchema.parse({
    schemaVersion: 1,
    productVersion,
    minCompatibleVersion,
  });
}

export const RASPBERRYCODE_COMPATIBILITY_MANIFEST = Object.freeze(createCompatibilityManifest());

interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

function parseVersion(value: string): ParsedVersion {
  const match = value
    .trim()
    .match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u);
  if (!match) throw new Error(`Invalid compatibility version: ${value}`);
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4]?.split(".") ?? [],
  };
}

function compareIdentifier(left: string, right: string): number {
  const leftNumeric = /^\d+$/u.test(left);
  const rightNumeric = /^\d+$/u.test(right);
  if (leftNumeric && rightNumeric) return Number(left) - Number(right);
  if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
  return left.localeCompare(right);
}

export function compareCompatibilityVersions(left: string, right: string): number {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (const key of ["major", "minor", "patch"] as const) {
    if (a[key] !== b[key]) return a[key] - b[key];
  }
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    return a.prerelease.length === b.prerelease.length ? 0 : a.prerelease.length === 0 ? 1 : -1;
  }
  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const leftIdentifier = a.prerelease[index];
    const rightIdentifier = b.prerelease[index];
    if (leftIdentifier === undefined || rightIdentifier === undefined) {
      return leftIdentifier === rightIdentifier ? 0 : leftIdentifier === undefined ? -1 : 1;
    }
    const comparison = compareIdentifier(leftIdentifier, rightIdentifier);
    if (comparison !== 0) return comparison;
  }
  return 0;
}

/**
 * 语义化版本比较（semver 前缀/预发布规则同 compareCompatibilityVersions）。
 * 供数据同步与远端更新提示使用：返回 <0 / 0 / >0 分别表示左旧、相等、左新。
 */
export function compareSemverVersions(left: string, right: string): number {
  return compareCompatibilityVersions(left, right);
}

export interface SourceServerCompatibilityResult {  compatible: boolean;
  updateAvailable: boolean;
  newerEndpoint: "controller" | "server" | "equal";
  upgradeTarget?: "controller" | "server";
  newerVersion: string;
  olderVersion: string;
  requiredMinimumVersion: string;
}

export function evaluateSourceServerCompatibility(
  controller: CompatibilityManifest,
  server: CompatibilityManifest,
): SourceServerCompatibilityResult {
  const comparison = compareCompatibilityVersions(controller.productVersion, server.productVersion);
  const newerEndpoint = comparison > 0 ? "controller" : comparison < 0 ? "server" : "equal";
  const newer = comparison >= 0 ? controller : server;
  const older = comparison >= 0 ? server : controller;
  const compatible =
    compareCompatibilityVersions(older.productVersion, newer.minCompatibleVersion) >= 0;
  return {
    compatible,
    updateAvailable: comparison !== 0,
    newerEndpoint,
    ...(!compatible
      ? { upgradeTarget: comparison >= 0 ? ("server" as const) : ("controller" as const) }
      : {}),
    newerVersion: newer.productVersion,
    olderVersion: older.productVersion,
    requiredMinimumVersion: newer.minCompatibleVersion,
  };
}
