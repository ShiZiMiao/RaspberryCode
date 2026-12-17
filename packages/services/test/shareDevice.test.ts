import { afterEach, describe, expect, it, vi } from "vitest";
import type { ICredentialService } from "../src/credential/credential.js";
import {
  SHARE_DEVICE_ID_KEY,
  SHARE_DEVICE_SECRET_KEY,
  ensureShareDeviceCredentials,
  isShareAuthError,
  markShareAuthError,
  resetShareDeviceCredentials,
  resolveShareServiceConfig,
  sha256Hex,
  withShareDeviceAuth,
} from "../src/raspberrycode-session/shareDevice.js";

function createMemoryCredentialService(
  initial: Record<string, string> = {},
): ICredentialService & { values: Map<string, string> } {
  const values = new Map(Object.entries(initial));
  return {
    values,
    async load(key) {
      return values.get(key) ?? null;
    },
    async save(key, value) {
      values.set(key, value);
    },
    async delete(key) {
      values.delete(key);
    },
  };
}

function stubRegistration(): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(
    async () => new Response(JSON.stringify({ code: 0, msg: "ok" }), { status: 200 }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const originalShareEnv = {
  base: process.env.RASPBERRYCODE_SHARE_API_BASE,
  admin: process.env.RASPBERRYCODE_SHARE_TOKEN,
  registration: process.env.RASPBERRYCODE_SHARE_REGISTRATION_TOKEN,
};

afterEach(() => {
  vi.unstubAllGlobals();
  for (const [key, value] of [
    ["RASPBERRYCODE_SHARE_API_BASE", originalShareEnv.base],
    ["RASPBERRYCODE_SHARE_TOKEN", originalShareEnv.admin],
    ["RASPBERRYCODE_SHARE_REGISTRATION_TOKEN", originalShareEnv.registration],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("ensureShareDeviceCredentials", () => {
  const params = {
    baseUrl: "https://share.example.com",
    registrationToken: "registration-token",
  };

  it("首次使用自动注册并保存设备密钥", async () => {
    const credentialService = createMemoryCredentialService();
    const fetchMock = stubRegistration();

    const device = await ensureShareDeviceCredentials({ ...params, credentialService });

    expect(device.deviceId).toMatch(/^[0-9a-f-]{36}$/u);
    expect(device.secret.length).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://share.example.com/api/v1/devices/register");
    expect((init.headers as Record<string, string>).authorization).toBe(
      "Bearer registration-token",
    );
    expect(JSON.parse(String(init.body))).toMatchObject({
      device_id: device.deviceId,
      device_secret_hash: sha256Hex(device.secret),
    });
    expect(credentialService.values.get(SHARE_DEVICE_ID_KEY)).toBe(device.deviceId);
    expect(credentialService.values.get(SHARE_DEVICE_SECRET_KEY)).toBe(device.secret);
  });

  it("已有设备凭据时直接复用，不重复注册", async () => {
    const credentialService = createMemoryCredentialService({
      [SHARE_DEVICE_ID_KEY]: "device-id",
      [SHARE_DEVICE_SECRET_KEY]: "device-secret",
    });
    const fetchMock = stubRegistration();

    await expect(ensureShareDeviceCredentials({ ...params, credentialService })).resolves.toEqual({
      deviceId: "device-id",
      secret: "device-secret",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("注册失败时抛出服务端消息且不落盘", async () => {
    const credentialService = createMemoryCredentialService();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ code: 3201, msg: "registration token required" }), {
            status: 401,
          }),
      ),
    );

    await expect(ensureShareDeviceCredentials({ ...params, credentialService })).rejects.toThrow(
      "registration token required",
    );
    expect(credentialService.values.size).toBe(0);
  });
});

describe("resetShareDeviceCredentials", () => {
  it("同时删除设备 ID 与密钥，保留其他凭据", async () => {
    const credentialService = createMemoryCredentialService({
      [SHARE_DEVICE_ID_KEY]: "device-id",
      [SHARE_DEVICE_SECRET_KEY]: "device-secret",
      "connection-profile:x:password": "keep-me",
    });

    await resetShareDeviceCredentials(credentialService);

    expect(credentialService.values.has(SHARE_DEVICE_ID_KEY)).toBe(false);
    expect(credentialService.values.has(SHARE_DEVICE_SECRET_KEY)).toBe(false);
    expect(credentialService.values.get("connection-profile:x:password")).toBe("keep-me");
  });
});

describe("resolveShareServiceConfig", () => {
  it("未配置时使用默认分享服务地址且 token 为空", () => {
    delete process.env.RASPBERRYCODE_SHARE_API_BASE;
    delete process.env.RASPBERRYCODE_SHARE_TOKEN;
    delete process.env.RASPBERRYCODE_SHARE_REGISTRATION_TOKEN;

    expect(resolveShareServiceConfig()).toEqual({
      baseUrl: "https://raspberrycode-share.shizimiao.cc.cd",
      adminToken: null,
      registrationToken: null,
    });
  });

  it("运行时环境变量覆盖地址并去掉尾斜杠，token 做 trim", () => {
    process.env.RASPBERRYCODE_SHARE_API_BASE = "http://127.0.0.1:8787///";
    process.env.RASPBERRYCODE_SHARE_TOKEN = "  admin-token  ";
    process.env.RASPBERRYCODE_SHARE_REGISTRATION_TOKEN = "  runtime-token  ";

    expect(resolveShareServiceConfig()).toEqual({
      baseUrl: "http://127.0.0.1:8787",
      adminToken: "admin-token",
      registrationToken: "runtime-token",
    });
  });

  it("构建期注入的注册 token 优先于运行时环境变量", async () => {
    vi.resetModules();
    vi.doMock("@raspberrycode/shared", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@raspberrycode/shared")>()),
      RASPBERRYCODE_SHARE_REGISTRATION_TOKEN: "compiled-token",
    }));
    process.env.RASPBERRYCODE_SHARE_REGISTRATION_TOKEN = "runtime-token";

    const fresh = await import("../src/raspberrycode-session/shareDevice.js");

    expect(fresh.resolveShareServiceConfig().registrationToken).toBe("compiled-token");
    vi.doUnmock("@raspberrycode/shared");
    vi.resetModules();
  });
});

describe("withShareDeviceAuth", () => {
  const params = {
    baseUrl: "https://share.example.com",
    registrationToken: "registration-token",
  };

  it("凭据有效时直接执行一次，不触发注册", async () => {
    const credentialService = createMemoryCredentialService({
      [SHARE_DEVICE_ID_KEY]: "device-id",
      [SHARE_DEVICE_SECRET_KEY]: "device-secret",
    });
    const fetchMock = stubRegistration();
    const run = vi.fn(async (device: { token: string }) => device.token);

    await expect(withShareDeviceAuth({ ...params, credentialService, run })).resolves.toBe(
      "device-id.device-secret",
    );
    expect(run).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("设备身份被 401 拒绝时清除旧凭据并重新注册一次后重试", async () => {
    const credentialService = createMemoryCredentialService({
      [SHARE_DEVICE_ID_KEY]: "stale-device",
      [SHARE_DEVICE_SECRET_KEY]: "stale-secret",
    });
    const fetchMock = stubRegistration();
    const seenTokens: string[] = [];
    const run = vi.fn(async (device: { deviceId: string; token: string }) => {
      seenTokens.push(device.token);
      if (seenTokens.length === 1) {
        throw markShareAuthError(new Error("authentication required"), 401);
      }
      return device.deviceId;
    });

    const result = await withShareDeviceAuth({ ...params, credentialService, run });

    expect(result).not.toBe("stale-device");
    expect(seenTokens[0]).toBe("stale-device.stale-secret");
    expect(seenTokens).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(credentialService.values.get(SHARE_DEVICE_ID_KEY)).toBe(result);
  });

  it("非 401 错误直接抛出且不清理凭据", async () => {
    const credentialService = createMemoryCredentialService({
      [SHARE_DEVICE_ID_KEY]: "device-id",
      [SHARE_DEVICE_SECRET_KEY]: "device-secret",
    });
    const fetchMock = stubRegistration();
    const run = vi.fn(async () => {
      throw new Error("network down");
    });

    await expect(withShareDeviceAuth({ ...params, credentialService, run })).rejects.toThrow(
      "network down",
    );

    expect(run).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(credentialService.values.get(SHARE_DEVICE_ID_KEY)).toBe("device-id");
  });

  it("重新注册后仍被拒绝时只重试一次并抛出", async () => {
    const credentialService = createMemoryCredentialService({
      [SHARE_DEVICE_ID_KEY]: "stale-device",
      [SHARE_DEVICE_SECRET_KEY]: "stale-secret",
    });
    stubRegistration();
    const run = vi.fn(async () => {
      throw markShareAuthError(new Error("authentication required"), 401);
    });

    await expect(withShareDeviceAuth({ ...params, credentialService, run })).rejects.toThrow(
      "authentication required",
    );
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe("isShareAuthError", () => {
  it("只把标记为 401 的错误识别为鉴权失败", () => {
    expect(isShareAuthError(markShareAuthError(new Error("x"), 401))).toBe(true);
    expect(isShareAuthError(markShareAuthError(new Error("x"), 500))).toBe(false);
    expect(isShareAuthError(new Error("x"))).toBe(false);
    expect(isShareAuthError("401")).toBe(false);
  });
});
