import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ws 是真实网络客户端：测试只验证 relay 的连接编排（注册 → 换 token → 建连 → auth_init），
// 因此用可手动触发 open 的假 socket，不建立真实 WebSocket。
const { FakeWebSocket, wsInstances } = vi.hoisted(() => {
  class FakeWebSocket {
    static readonly OPEN = 1;
    static readonly CLOSED = 3;
    static readonly instances: FakeWebSocket[] = [];
    readonly listeners = new Map<string, Array<(payload?: unknown) => void>>();
    readonly sent: string[] = [];
    readyState = 0;
    closed = false;

    constructor(readonly url: string) {
      FakeWebSocket.instances.push(this);
    }

    on(event: string, listener: (payload?: unknown) => void): this {
      const list = this.listeners.get(event) ?? [];
      list.push(listener);
      this.listeners.set(event, list);
      return this;
    }

    send(data: string): void {
      this.sent.push(data);
    }

    close(): void {
      this.closed = true;
      this.readyState = FakeWebSocket.CLOSED;
    }

    emit(event: string, payload?: unknown): void {
      if (event === "open") this.readyState = FakeWebSocket.OPEN;
      for (const listener of this.listeners.get(event) ?? []) listener(payload);
    }
  }
  return { FakeWebSocket, wsInstances: FakeWebSocket.instances };
});

vi.mock("ws", () => ({ WebSocket: FakeWebSocket, default: { WebSocket: FakeWebSocket } }));

import {
  ICredentialService,
  IRaspberryCodeAgentService,
  IRaspberryCodeTaskService,
  ServiceCollection,
} from "@raspberrycode/services";
import { startRemoteControlRelay } from "../src/host/remote-control/relayClient.js";

function createMemoryCredentialService(
  initial: Record<string, string>,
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

function createServices(credentialService: ICredentialService): ServiceCollection {
  return new ServiceCollection()
    .register(ICredentialService, credentialService)
    .register(IRaspberryCodeTaskService, {
      listTaskList: vi.fn(async () => ({ items: [] })),
    } as unknown as never)
    .register(IRaspberryCodeAgentService, {} as unknown as never);
}

function createLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status });
}

const originalEnv = {
  base: process.env.RASPBERRYCODE_SHARE_API_BASE,
  registration: process.env.RASPBERRYCODE_SHARE_REGISTRATION_TOKEN,
};

beforeEach(() => {
  wsInstances.length = 0;
  process.env.RASPBERRYCODE_SHARE_API_BASE = "https://share.example.com";
  process.env.RASPBERRYCODE_SHARE_REGISTRATION_TOKEN = "registration-token";
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const [key, value] of [
    ["RASPBERRYCODE_SHARE_API_BASE", originalEnv.base],
    ["RASPBERRYCODE_SHARE_REGISTRATION_TOKEN", originalEnv.registration],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("startRemoteControlRelay", () => {
  it("设备凭据被 401 拒绝时重新注册，并用新身份建立 relay 连接", async () => {
    const credentialService = createMemoryCredentialService({
      "share:device-id": "stale-device",
      "share:device-secret": "stale-secret",
    });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://share.example.com/api/v1/devices/register") {
        return jsonResponse({ code: 0, msg: "ok" });
      }
      const authorization = new Headers(init?.headers).get("authorization");
      if (url === "https://share.example.com/api/v1/remote/device") {
        return authorization === "Bearer stale-device.stale-secret"
          ? jsonResponse({ code: 3201, msg: "authentication required" }, 401)
          : jsonResponse({ code: 0, msg: "ok", data: { device_sid: "sid-new" } });
      }
      if (url === "https://share.example.com/api/v1/remote/token") {
        return jsonResponse({
          code: 0,
          msg: "ok",
          data: { token: "ws-token", expires_in: 3600 },
        });
      }
      throw new Error(`unexpected url: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const logger = createLogger();

    const handle = startRemoteControlRelay({
      services: createServices(credentialService),
      logger,
    });
    expect(handle).not.toBeNull();

    await vi.waitFor(() => expect(wsInstances).toHaveLength(1));
    const socket = wsInstances[0]!;
    expect(socket.url).toBe(
      `wss://share.example.com/api/v1/remote/ws2?token=ws-token&mid=${encodeURIComponent(
        credentialService.values.get("share:device-id")!,
      )}`,
    );
    expect(credentialService.values.get("share:device-id")).not.toBe("stale-device");
    expect(
      fetchMock.mock.calls.filter(
        ([input]) => String(input) === "https://share.example.com/api/v1/devices/register",
      ),
    ).toHaveLength(1);

    socket.emit("open");
    expect(logger.info).toHaveBeenCalledWith("[remote-control] relay connected", {
      deviceSid: "sid-new",
    });
    expect(JSON.parse(socket.sent[0]!)).toMatchObject({
      type: "auth_init",
      device_sid: "sid-new",
    });

    handle?.dispose();
    expect(socket.closed).toBe(true);
  });

  it("缺少注册 token 时不启动 relay 且不发起网络请求", () => {
    delete process.env.RASPBERRYCODE_SHARE_REGISTRATION_TOKEN;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const logger = createLogger();

    const handle = startRemoteControlRelay({
      services: createServices(createMemoryCredentialService({})),
      logger,
    });

    expect(handle).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      "[remote-control] registration token missing; relay disabled",
    );
  });

  it("非鉴权错误只记录失败并保持 relay 可重试", async () => {
    const credentialService = createMemoryCredentialService({
      "share:device-id": "device-id",
      "share:device-secret": "device-secret",
    });
    const fetchMock = vi.fn(async () => {
      throw new Error("network down");
    });
    vi.stubGlobal("fetch", fetchMock);
    const logger = createLogger();

    const handle = startRemoteControlRelay({
      services: createServices(credentialService),
      logger,
    });
    expect(handle).not.toBeNull();

    await vi.waitFor(() =>
      expect(logger.warn).toHaveBeenCalledWith(
        "[remote-control] relay connect failed",
        expect.any(Error),
      ),
    );
    expect(credentialService.values.get("share:device-id")).toBe("device-id");
    expect(wsInstances).toHaveLength(0);

    handle?.dispose();
  });
});
