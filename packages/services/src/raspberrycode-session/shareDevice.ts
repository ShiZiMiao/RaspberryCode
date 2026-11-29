// 分享/远控共用的设备身份与配置解析。
// 设备自动注册是「用户无感」的前提：首次使用时生成设备密钥，之后从凭据服务读取。
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { RASPBERRYCODE_SHARE_REGISTRATION_TOKEN } from "@raspberrycode/shared";
import type { ICredentialService } from "#src/credential/credential.js";

export const SHARE_DEVICE_ID_KEY = "share:device-id";
export const SHARE_DEVICE_SECRET_KEY = "share:device-secret";

export interface ShareServiceConfig {
  baseUrl: string;
  adminToken: string | null;
  registrationToken: string | null;
}

export function resolveShareServiceConfig(): ShareServiceConfig {
  const baseUrl = (
    process.env.RASPBERRYCODE_SHARE_API_BASE ?? "https://raspberrycode-share.shizimiao.cc.cd"
  ).replace(/\/+$/u, "");
  const adminToken = process.env.RASPBERRYCODE_SHARE_TOKEN?.trim() || null;
  const registrationToken =
    RASPBERRYCODE_SHARE_REGISTRATION_TOKEN.trim() ||
    process.env.RASPBERRYCODE_SHARE_REGISTRATION_TOKEN?.trim() ||
    null;
  return { baseUrl, adminToken, registrationToken };
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export interface ShareDeviceCredentials {
  deviceId: string;
  secret: string;
}

/** 读取或自动注册设备身份；并发调用可能各自注册，调用方应串行化首次注册。 */
export async function ensureShareDeviceCredentials(params: {
  credentialService: ICredentialService;
  baseUrl: string;
  registrationToken: string;
  deviceName?: string;
}): Promise<ShareDeviceCredentials> {
  const { credentialService, baseUrl, registrationToken } = params;
  const existingId = (await credentialService.load(SHARE_DEVICE_ID_KEY))?.trim();
  const existingSecret = (await credentialService.load(SHARE_DEVICE_SECRET_KEY))?.trim();
  if (existingId && existingSecret) {
    return { deviceId: existingId, secret: existingSecret };
  }
  const deviceId = randomUUID();
  const secret = randomBytes(32).toString("base64url");
  const response = await fetch(`${baseUrl}/api/v1/devices/register`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${registrationToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      device_id: deviceId,
      device_secret_hash: sha256Hex(secret),
      name: params.deviceName ?? hostname(),
    }),
  });
  const text = await response.text();
  let body: { code?: number; msg?: string };
  try {
    body = JSON.parse(text) as { code?: number; msg?: string };
  } catch {
    throw new Error(`share registration returned non-JSON (HTTP ${response.status})`);
  }
  if (!response.ok || body.code !== 0) {
    throw new Error(body.msg || `share registration failed with HTTP ${response.status}`);
  }
  await credentialService.save(SHARE_DEVICE_ID_KEY, deviceId);
  await credentialService.save(SHARE_DEVICE_SECRET_KEY, secret);
  return { deviceId, secret };
}
