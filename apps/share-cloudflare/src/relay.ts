// Durable Object：每个 device_sid 一个房间，负责 device/terminal 配对与消息转发。
// 协议对齐上游 relay V2 的核心消息：auth_init / auth_ack / pair_status_query /
// pair_status_ack / data / error。
declare const WebSocketPair: {
  new (): { 0: WebSocket; 1: WebSocket };
};

interface RelayEnv {
  DB: D1Database;
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

export class RelayRoom {
  private device?: WebSocket;
  private terminal?: WebSocket;

  constructor(
    private readonly state: DurableObjectState,
    private readonly env: RelayEnv,
  ) {}

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade") !== "websocket") {
      return new Response("expected websocket", { status: 426 });
    }
    const role = request.headers.get("x-relay-role");
    if (role !== "device" && role !== "terminal") {
      return new Response("missing role", { status: 400 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();

    if (role === "device") {
      if (this.device) {
        // 先告知旧连接被替换，再关闭；客户端据此停止重连，避免多窗口互相踢下线。
        this.send(this.device, {
          type: "error",
          code: "KICKED",
          message: "replaced by another connection",
          server_ts: nowSeconds(),
        });
        this.device.close(1000, "replaced");
      }
      this.device = server;
    } else {
      if (this.terminal) {
        this.send(this.terminal, {
          type: "error",
          code: "KICKED",
          message: "replaced by another connection",
          server_ts: nowSeconds(),
        });
        this.terminal.close(1000, "replaced");
      }
      this.terminal = server;
    }

    server.addEventListener("message", (event) => this.onMessage(server, event.data));
    server.addEventListener("close", () => this.onClose(server));
    server.addEventListener("error", () => this.onClose(server));

    return new Response(null, { status: 101, webSocket: client });
  }

  private pairStatus(): "waiting" | "matched" {
    return this.device && this.terminal ? "matched" : "waiting";
  }

  private send(socket: WebSocket, message: unknown): void {
    try {
      socket.send(JSON.stringify(message));
    } catch {
      // 连接已关闭时忽略；close 事件会负责清理。
    }
  }

  private notifyPairStatus(): void {
    const status = this.pairStatus();
    for (const socket of [this.device, this.terminal]) {
      if (socket) {
        this.send(socket, {
          type: "pair_status_ack",
          pair_status: status,
          server_ts: nowSeconds(),
        });
      }
    }
  }

  private onMessage(socket: WebSocket, raw: unknown): void {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(String(raw)) as Record<string, unknown>;
    } catch {
      this.send(socket, { type: "error", code: "WRONG_PARAM", message: "invalid json" });
      return;
    }

    if (message.type === "auth_init") {
      this.send(socket, {
        type: "auth_ack",
        device_sid: message.device_sid,
        pair_status: this.pairStatus(),
        server_ts: nowSeconds(),
      });
      this.notifyPairStatus();
      return;
    }

    if (message.type === "pair_status_query") {
      this.send(socket, {
        type: "pair_status_ack",
        pair_status: this.pairStatus(),
        server_ts: nowSeconds(),
      });
      return;
    }

    if (message.type === "data") {
      const peer = socket === this.device ? this.terminal : this.device;
      if (!peer) {
        this.send(socket, {
          type: "error",
          code: "DEVICE_OFFLINE",
          message: "peer offline",
          server_ts: nowSeconds(),
        });
        return;
      }
      this.send(peer, {
        type: "data",
        payload: message.payload,
        server_ts: nowSeconds(),
      });
      return;
    }

    this.send(socket, { type: "error", code: "WRONG_PARAM", message: "unknown type" });
  }

  private onClose(socket: WebSocket): void {
    if (socket === this.device) this.device = undefined;
    if (socket === this.terminal) this.terminal = undefined;
    this.notifyPairStatus();
  }
}
