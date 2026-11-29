import { createServer } from "node:http";
import { once } from "node:events";

/**
 * 本地 client/configs 服务：帮助菜单的漏洞入口等配置从这里读取。
 * 只提供测试需要的通用响应控制，不承载具体业务字段。
 */
export async function startHelpConfigFixture() {
  let payload: unknown = { code: 0, data: { configs: {} } };
  let status = 200;
  let raw: string | undefined;
  let responseGate: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  const requests: Array<{ url: string; headers: Record<string, string | string[] | undefined> }> =
    [];
  const server = createServer((req, res) => {
    if (!req.url?.startsWith("/api/v1/client/configs?")) {
      res.writeHead(404);
      res.end();
      return;
    }
    requests.push({ url: req.url, headers: req.headers });
    // 服务端刻意允许缓存；客户端 no-store 应保证新页面仍拿到新响应。
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=3600",
      "Access-Control-Allow-Origin": "*",
    });
    const body = raw ?? JSON.stringify(payload);
    if (responseGate) void responseGate.promise.then(() => res.end(body));
    else res.end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No fixture listener");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    holdResponses() {
      if (responseGate) throw new Error("Help config responses are already held");
      const gate = Promise.withResolvers<void>();
      responseGate = gate;
      return () => {
        responseGate = undefined;
        gate.resolve();
      };
    },
    setClientConfigs(configs: Record<string, unknown>) {
      payload = { code: 0, data: { configs } };
      status = 200;
      raw = undefined;
    },
    async close() {
      responseGate?.resolve();
      server.closeAllConnections();
      await new Promise<void>((resolveClose, reject) =>
        server.close((error) => (error ? reject(error) : resolveClose())),
      );
    },
  };
}
