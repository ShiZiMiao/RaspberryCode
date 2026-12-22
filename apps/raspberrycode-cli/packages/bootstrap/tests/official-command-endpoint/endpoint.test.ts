/* 官方插件命令进程的代理端点（技术方案 5.8）：CLI 不持有凭证，端点按 session token 认出会话、
 * 只放行 OFFICIAL_COMMAND_ROUTES 里的接口、向 host 现取身份头后转发给 raspberrycode-server。
 * 官方插件移除后放行清单为空，端点只保留 token 隔离、拒绝与关闭语义；这里用真实的 UDS 验证这些
 * 行为，凭证解析由 host 侧测试覆盖。 */
import { stat } from "node:fs/promises";
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import { dirname } from "node:path";
import { afterEach, assert, describe, expect, it, vi } from "vitest";
import {
  RASPBERRYCODE_OFFICIAL_ENDPOINT_ENV_KEY,
  RASPBERRYCODE_OFFICIAL_ENDPOINT_TOKEN_ENV_KEY,
} from "@raspberrycode/shared";
import type { ExecutionPort, ExecutionRequest } from "@raspberrycode/contracts";
import {
  supportsBackgroundTaskWaiter,
  supportsBashBackgroundLifecycle,
  type BackgroundTaskWaiterExecutionPort,
  type BashBackgroundLifecycleExecutionPort,
} from "@raspberrycode/core";
import {
  createOfficialCommandEndpoint,
  withOfficialCommandEnv,
  type OfficialCommandEndpoint,
} from "../../src/official-command-endpoint/index.js";
import { createOfficialCommandAuthHeadersPort } from "../../src/raspberrycode-protocol/official-mcp-auth-port.js";

const IDENTITY = { Authorization: "Bearer zcode-jwt", "X-Bigmodel-Authorization": "Bearer maas" };
const WORKSPACE_A = { workspacePath: "/w/a" };
const WORKSPACE_B = { workspacePath: "/w/b", workspaceIdentity: "remote:b" };

type Seen = { method: string; url: string; headers: IncomingHttpHeaders; body: Buffer };

async function startUpstream(): Promise<{ origin: string; seen: Seen[]; server: Server }> {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const entry = {
        body: Buffer.concat(chunks),
        headers: req.headers,
        method: req.method ?? "",
        url: req.url ?? "",
      };
      seen.push(entry);
      res
        .writeHead(200, { "content-type": "application/json", "set-cookie": "a=b" })
        .end(JSON.stringify({ code: 0, msg: "success", data: { ok: true }, logid: "l" }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  return { origin: `http://127.0.0.1:${address.port}`, seen, server };
}

function call(
  env: Record<string, string>,
  path: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: Buffer | string;
    token?: string;
  } = {},
): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const body = init.body;
    const req = request(
      {
        socketPath: env[RASPBERRYCODE_OFFICIAL_ENDPOINT_ENV_KEY],
        path,
        method: init.method ?? "GET",
        headers: {
          Authorization: `Bearer ${init.token ?? env[RASPBERRYCODE_OFFICIAL_ENDPOINT_TOKEN_ENV_KEY]}`,
          ...(body !== undefined ? { "Content-Length": String(Buffer.byteLength(body)) } : {}),
          ...init.headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            body: Buffer.concat(chunks).toString(),
            headers: res.headers,
            status: res.statusCode ?? 0,
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

describe("official command endpoint", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()!();
  });

  async function setup(options: { resolveHeaders?: ReturnType<typeof vi.fn> } = {}) {
    const upstream = await startUpstream();
    cleanups.push(() => new Promise((resolve) => upstream.server.close(() => resolve())));
    const resolveHeaders =
      options.resolveHeaders ?? vi.fn(async () => ({ ok: true as const, headers: IDENTITY }));
    const endpoint: OfficialCommandEndpoint = createOfficialCommandEndpoint({
      appVersion: "3.16.0",
      fetch: globalThis.fetch,
      resolveHeaders,
      resolveRaspberryCodeApiOrigin: () => upstream.origin,
    });
    cleanups.push(() => endpoint.close());
    return { endpoint, resolveHeaders, upstream };
  }

  it("gives each session its own token on one private socket", async () => {
    const { endpoint } = await setup();
    const a = await endpoint.envForSession("session-a", WORKSPACE_A);
    const again = await endpoint.envForSession("session-a", WORKSPACE_A);
    const b = await endpoint.envForSession("session-b", WORKSPACE_B);

    expect(again).toEqual(a);
    expect(b[RASPBERRYCODE_OFFICIAL_ENDPOINT_ENV_KEY]).toBe(a[RASPBERRYCODE_OFFICIAL_ENDPOINT_ENV_KEY]);
    expect(b[RASPBERRYCODE_OFFICIAL_ENDPOINT_TOKEN_ENV_KEY]).not.toBe(
      a[RASPBERRYCODE_OFFICIAL_ENDPOINT_TOKEN_ENV_KEY],
    );
    if (process.platform !== "win32") {
      const dir = await stat(dirname(a[RASPBERRYCODE_OFFICIAL_ENDPOINT_ENV_KEY]!));
      expect(dir.mode & 0o077).toBe(0);
    }
  });

  it("rejects unknown tokens and every path without asking for identity", async () => {
    const { endpoint, resolveHeaders, upstream } = await setup();
    const env = await endpoint.envForSession("session-a", WORKSPACE_A);

    const badToken = await call(env, "/api/v1/usage", { token: "forged" });
    expect(badToken.status).toBe(403);
    expect(badToken.headers["x-raspberrycode-official-endpoint-error"]).toBe("invalid");

    // 官方插件移除后放行清单为空：任何路径都拿不到用户身份。
    for (const path of ["/api/v1/usage", "/api/v1/users/me", "/api/v1/usagex", "/"]) {
      const res = await call(env, path);
      expect(res.status, path).toBe(403);
      expect(JSON.parse(res.body).code).toBe(2007);
    }
    expect(resolveHeaders).not.toHaveBeenCalled();
    expect(upstream.seen).toHaveLength(0);
  });

  it("stops serving and removes the socket on close", async () => {
    const { endpoint } = await setup();
    const env = await endpoint.envForSession("session-a", WORKSPACE_A);
    await endpoint.close();

    await expect(call(env, "/api/v1/usage")).rejects.toThrow();
    expect(await endpoint.envForSession("session-a", WORKSPACE_A)).toEqual({});
    if (process.platform !== "win32") {
      await expect(stat(dirname(env[RASPBERRYCODE_OFFICIAL_ENDPOINT_ENV_KEY]!))).rejects.toThrow();
    }
  });
});

describe("withOfficialCommandEnv", () => {
  function fakePort() {
    const run = vi.fn(async (_request: ExecutionRequest) => ({}) as never);
    const start = vi.fn(async (_request: ExecutionRequest) => ({}) as never);
    const getBackgroundTask = vi.fn(async () => undefined);
    return { getBackgroundTask, run, start } satisfies ExecutionPort;
  }
  const request = (env?: ExecutionRequest["env"]): ExecutionRequest =>
    ({ command: { mode: "shell", command: "true" }, ...(env ? { env } : {}) }) as ExecutionRequest;

  it("adds the session endpoint env to foreground and background runs", async () => {
    const port = fakePort();
    const wrapped = withOfficialCommandEnv(port, async () => ({ RASPBERRYCODE_OFFICIAL_ENDPOINT: "/s" }));

    await wrapped.run(request({ set: { A: "1", RASPBERRYCODE_OFFICIAL_ENDPOINT: "/forged" } }));
    await wrapped.start!(request());
    await wrapped.run(request({ base: "empty" }));

    expect(port.run.mock.calls[0]![0].env).toEqual({
      set: { A: "1", RASPBERRYCODE_OFFICIAL_ENDPOINT: "/s" },
    });
    expect(port.start.mock.calls[0]![0].env).toEqual({ set: { RASPBERRYCODE_OFFICIAL_ENDPOINT: "/s" } });
    expect(port.run.mock.calls[1]![0].env).toEqual({ base: "empty" });
    expect(wrapped.getBackgroundTask).toBeDefined();
    expect(wrapped.cancelBackgroundTask).toBeUndefined();
    expect(supportsBashBackgroundLifecycle(wrapped)).toBe(false);
    expect(supportsBackgroundTaskWaiter(wrapped)).toBe(false);
  });

  const lifecycleModes = ["explicit", "auto_on_timeout"] as const;
  const backgroundOutcome = {
    kind: "backgrounded" as const,
    task: { taskId: "task-1", status: "running" as const, startedAt: new Date(0) },
  };

  it.each(lifecycleModes)(
    "preserves the %s Bash lifecycle and injects the session env",
    async (mode) => {
      const runBash = vi
        .fn<BashBackgroundLifecycleExecutionPort["runBashWithBackgroundLifecycle"]>()
        .mockResolvedValue(backgroundOutcome);
      const port = Object.freeze({ ...fakePort(), runBashWithBackgroundLifecycle: runBash });
      const endpointEnv = {
        RASPBERRYCODE_OFFICIAL_ENDPOINT: "/session",
        RASPBERRYCODE_OFFICIAL_ENDPOINT_TOKEN: "token",
      };
      const resolveEnv = vi.fn(async () => endpointEnv);
      const wrapped = withOfficialCommandEnv(port, resolveEnv);
      const originalRequest = request({ set: { A: "1", RASPBERRYCODE_OFFICIAL_ENDPOINT: "/forged" } });
      const lifecycle = { mode };
      const options = { signal: new AbortController().signal, onEvent: vi.fn() };

      assert(
        supportsBashBackgroundLifecycle(wrapped),
        "environment wrapper lost the Bash lifecycle",
      );
      const result = await wrapped.runBashWithBackgroundLifecycle(
        originalRequest,
        lifecycle,
        options,
      );

      expect(result).toBe(backgroundOutcome);
      expect(runBash).toHaveBeenCalledTimes(1);
      expect(runBash.mock.contexts[0]).toBe(port);
      const [forwardedRequest, forwardedLifecycle, forwardedOptions] = runBash.mock.calls[0]!;
      expect(forwardedRequest).toEqual({
        ...originalRequest,
        env: { set: { A: "1", ...endpointEnv } },
      });
      expect(forwardedLifecycle).toBe(lifecycle);
      expect(forwardedOptions).toBe(options);
      expect(originalRequest.env?.set?.RASPBERRYCODE_OFFICIAL_ENDPOINT).toBe("/forged");
      expect(resolveEnv).toHaveBeenCalledTimes(1);
      expect(port.run).not.toHaveBeenCalled();
      expect(port.start).not.toHaveBeenCalled();
    },
  );

  it.each(lifecycleModes)(
    "preserves a clean environment for the %s Bash lifecycle",
    async (mode) => {
      const runBash = vi
        .fn<BashBackgroundLifecycleExecutionPort["runBashWithBackgroundLifecycle"]>()
        .mockResolvedValue(backgroundOutcome);
      const resolveEnv = vi.fn(async () => ({ RASPBERRYCODE_OFFICIAL_ENDPOINT: "/session" }));
      const port = { ...fakePort(), runBashWithBackgroundLifecycle: runBash };
      const wrapped = withOfficialCommandEnv(port, resolveEnv);
      const originalRequest = request({ base: "empty" });

      assert(supportsBashBackgroundLifecycle(wrapped));
      await wrapped.runBashWithBackgroundLifecycle(originalRequest, { mode });

      expect(runBash.mock.calls[0]![0]).toBe(originalRequest);
      expect(resolveEnv).not.toHaveBeenCalled();
    },
  );

  it("preserves lifecycle errors when the endpoint env is unavailable", async () => {
    const failure = new Error("execution failed");
    const runBash = vi
      .fn<BashBackgroundLifecycleExecutionPort["runBashWithBackgroundLifecycle"]>()
      .mockRejectedValue(failure);
    const resolveEnv = vi.fn().mockRejectedValue(new Error("listen failed"));
    const warn = vi.fn();
    const port = { ...fakePort(), runBashWithBackgroundLifecycle: runBash };
    const wrapped = withOfficialCommandEnv(port, resolveEnv, { warn });
    const originalRequest = request();

    assert(supportsBashBackgroundLifecycle(wrapped));
    await expect(
      wrapped.runBashWithBackgroundLifecycle(originalRequest, { mode: "explicit" }),
    ).rejects.toBe(failure);

    expect(runBash.mock.calls[0]![0]).toBe(originalRequest);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("preserves the background task waiter so tracking does not fall back to polling", async () => {
    const snapshot = {
      taskId: "task-1",
      status: "completed" as const,
      startedAt: new Date(0),
    };
    const waitForBackgroundTask = vi
      .fn<BackgroundTaskWaiterExecutionPort["waitForBackgroundTask"]>()
      .mockResolvedValue(snapshot);
    const port = Object.freeze({ ...fakePort(), waitForBackgroundTask });
    const wrapped = withOfficialCommandEnv(port, async () => ({
      RASPBERRYCODE_OFFICIAL_ENDPOINT: "/session",
    }));
    const options = { signal: new AbortController().signal };

    assert(supportsBackgroundTaskWaiter(wrapped), "environment wrapper lost the background waiter");
    const result = await wrapped.waitForBackgroundTask("task-1", options);

    expect(result).toBe(snapshot);
    expect(waitForBackgroundTask).toHaveBeenCalledTimes(1);
    expect(waitForBackgroundTask.mock.contexts[0]).toBe(port);
    expect(waitForBackgroundTask.mock.calls[0]).toEqual(["task-1", options]);
  });

  it("still runs the command when the endpoint is unavailable", async () => {
    const port = fakePort();
    const warn = vi.fn();
    const wrapped = withOfficialCommandEnv(
      port,
      async () => {
        throw new Error("listen failed");
      },
      { warn },
    );

    await wrapped.run(request());
    expect(port.run.mock.calls[0]![0].env).toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});

describe("createOfficialCommandAuthHeadersPort", () => {
  const ask = (workspace: { workspacePath: string; workspaceIdentity?: string } = WORKSPACE_A) => ({
    pluginId: "documents",
    targetOrigin: "https://raspberrycode.test",
    workspace,
  });

  it("asks for plugin-command identity with the session workspace and without an mcpKey", async () => {
    const requestClient = vi.fn(async () => ({ ok: true as const, headers: IDENTITY }));
    const port = createOfficialCommandAuthHeadersPort({
      resolveContext: () => ({ requestClient }) as never,
    });

    await expect(port.resolveHeaders(ask())).resolves.toEqual({ ok: true, headers: IDENTITY });
    await port.resolveHeaders(ask(WORKSPACE_B));
    const params = (requestClient.mock.calls as unknown as [string, Record<string, unknown>][]).map(
      ([, value]) => value,
    );
    expect(params[0]).toMatchObject({
      consumer: "plugin-command",
      pluginId: "documents",
      targetOrigin: "https://raspberrycode.test",
      workspace: { workspaceKey: "/w/a", workspacePath: "/w/a" },
    });
    expect(params[0]).not.toHaveProperty("mcpKey");
    expect(params[1]).toMatchObject({
      workspace: { workspaceIdentity: "remote:b", workspaceKey: "remote:b", workspacePath: "/w/b" },
    });
  });

  it("is unavailable before the protocol server is ready or when the host fails", async () => {
    const before = createOfficialCommandAuthHeadersPort({ resolveContext: () => undefined });
    await expect(before.resolveHeaders(ask())).resolves.toEqual({
      ok: false,
      reason: "official_auth_unavailable",
    });

    const warn = vi.fn();
    const failing = createOfficialCommandAuthHeadersPort({
      logger: { warn },
      resolveContext: () =>
        ({
          requestClient: vi
            .fn()
            .mockRejectedValue(new Error("Request workspace is not owned by this CLI")),
        }) as never,
    });
    await expect(failing.resolveHeaders(ask())).resolves.toEqual({
      ok: false,
      reason: "official_auth_unavailable",
    });
    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        error: "Request workspace is not owned by this CLI",
        event: "raspberrycode_protocol.official_command_endpoint.auth_request_failed",
        workspaceKey: "/w/a",
      }),
    );
  });
});
