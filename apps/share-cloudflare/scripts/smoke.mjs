import { createHash, randomBytes, randomUUID } from "node:crypto";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const ADMIN = process.env.AUTH_TOKEN ?? "dev-token-change-me";
const REGISTRATION = process.env.REGISTRATION_TOKEN ?? "dev-registration-token";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function api(path, init = {}, token = ADMIN) {
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: response.status, body };
}

async function registerDevice(name) {
  const deviceId = randomUUID();
  const deviceSecret = randomBytes(32).toString("base64url");
  const registered = await api(
    "/api/v1/devices/register",
    {
      method: "POST",
      body: JSON.stringify({
        device_id: deviceId,
        device_secret_hash: sha256(deviceSecret),
        name,
      }),
    },
    REGISTRATION,
  );
  assert(registered.status === 200, `register device failed: ${JSON.stringify(registered)}`);
  return { deviceId, deviceSecret, token: `${deviceId}.${deviceSecret}` };
}

function openSocket(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const messages = [];
    socket.addEventListener("message", (event) => messages.push(JSON.parse(event.data)));
    socket.addEventListener("open", () => resolve({ socket, messages }));
    socket.addEventListener("error", () => reject(new Error(`websocket error: ${url}`)));
  });
}

function waitFor(messages, predicate, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      const found = messages.find(predicate);
      if (found) {
        clearInterval(timer);
        resolve(found);
      } else if (Date.now() - startedAt > timeoutMs) {
        clearInterval(timer);
        reject(new Error("timeout waiting for websocket message"));
      }
    }, 50);
  });
}

async function main() {
  console.log("1. register device A");
  const deviceA = await registerDevice("smoke-a");
  console.log("   device:", deviceA.deviceId);

  console.log("2. capabilities");
  const capabilities = await api("/shares/capabilities", {}, deviceA.token);
  assert(capabilities.status === 200, `capabilities failed: ${JSON.stringify(capabilities)}`);
  assert(capabilities.body.data.schema_version === 1, "schema_version mismatch");
  assert(capabilities.body.data.max_artifact_count === 0, "artifact count should be 0");

  console.log("3. prepare share");
  const now = Date.now();
  const rows = [
    {
      rowId: 1,
      turnId: "turn-1",
      kind: "turnHeader",
      origin: "userInput",
      state: "completedSuccess",
      startedAt: now - 5000,
      endedAt: now,
      activeMs: 4200,
    },
    {
      rowId: 2,
      turnId: "turn-1",
      kind: "userInput",
      origin: "realUser",
      text: "hello from cloudflare",
      createdAt: now - 5000,
      createdAtSeq: 0,
    },
    {
      rowId: 3,
      turnId: "turn-1",
      kind: "reasoning",
      text: "先确认分享契约。",
      state: "complete",
      durationMs: 800,
      createdAt: now - 4000,
      createdAtSeq: 1,
    },
    {
      rowId: 4,
      turnId: "turn-1",
      kind: "toolCall",
      toolCallId: "tool-1",
      toolName: "Bash",
      status: "success",
      inputText: JSON.stringify({ command: "pnpm test" }),
      input: { command: "pnpm test" },
      output: { text: "all tests passed" },
      createdAt: now - 3000,
      createdAtSeq: 2,
    },
    {
      rowId: 5,
      turnId: "turn-1",
      kind: "assistantText",
      text: "share contract smoke **ok**",
      state: "complete",
      createdAt: now - 2000,
      createdAtSeq: 3,
    },
  ];
  const prepared = await api(
    "/shares/preparations",
    {
      method: "POST",
      body: JSON.stringify({
        client_request_id: `smoke-${Date.now()}`,
        title: "Cloudflare Share Contract",
        schema_version: 1,
        access_mode: "public_readonly",
        payload_sha256: sha256(JSON.stringify(rows)),
        artifact_count: 0,
        ttl_ms: 60 * 60 * 1000,
      }),
    },
    deviceA.token,
  );
  assert(prepared.status === 200, `prepare failed: ${JSON.stringify(prepared)}`);
  assert(prepared.body.data.status === "preparing", "preparation status mismatch");
  const preparationId = prepared.body.data.preparation_id;

  console.log("4. confirm share");
  const confirmed = await api(
    `/shares/preparations/${preparationId}/confirm`,
    {
      method: "POST",
      body: JSON.stringify({
        selected_product_turn_ids: ["turn-1"],
        projection: { rows },
        integrity: {
          projection_sha256: sha256(JSON.stringify(rows)),
          artifact_set_sha256: sha256("[]"),
        },
        disclosure_confirmation: {
          version: 1,
          accepted_at: Date.now(),
          acknowledged_no_secret_detection: true,
        },
      }),
    },
    deviceA.token,
  );
  assert(confirmed.status === 200, `confirm failed: ${JSON.stringify(confirmed)}`);
  const code = confirmed.body.data.share_code;
  assert(confirmed.body.data.share_url.endsWith(`/share/${code}`), "share_url mismatch");

  console.log("5. preview share");
  const preview = await api(`/shares/${code}/preview`);
  assert(preview.status === 200, `preview failed: ${JSON.stringify(preview)}`);
  assert(preview.body.data.rows.length === rows.length, "preview rows mismatch");
  assert(preview.body.data.artifacts.length === 0, "preview artifacts should be empty");

  console.log("6. render share page");
  const page = await fetch(`${BASE}/share/${code}`);
  const pageHtml = await page.text();
  assert(page.status === 200, `share page should be 200, got ${page.status}`);
  assert(pageHtml.includes("Cloudflare Share Contract"), "share page missing title");
  assert(pageHtml.includes("hello from cloudflare"), "share page missing user text");
  assert(pageHtml.includes("share contract smoke"), "share page missing assistant text");
  assert(pageHtml.includes("<strong>ok</strong>"), "share page missing markdown bold");
  assert(pageHtml.includes("先确认分享契约。"), "share page missing reasoning");
  assert(pageHtml.includes("Bash"), "share page missing tool name");
  assert(pageHtml.includes("all tests passed"), "share page missing tool output");
  assert(pageHtml.includes("第 1 轮"), "share page missing turn divider");
  assert(!pageHtml.includes('"kind": "userInput"'), "share page should not dump raw JSON");
  const cnPage = await fetch(`${BASE}/cn/share/${code}`);
  const cnHtml = await cnPage.text();
  assert(cnPage.status === 200, `cn share page should be 200, got ${cnPage.status}`);
  assert(cnHtml.includes("hello from cloudflare"), "cn share page missing user text");

  console.log("7. list mine (device A)");
  const mine = await api("/shares/mine", {}, deviceA.token);
  assert(mine.status === 200, `mine failed: ${JSON.stringify(mine)}`);
  const item = mine.body.data.items.find((entry) => entry.share_code === code);
  assert(item, "share missing from device A list");

  console.log("8. device isolation");
  const deviceB = await registerDevice("smoke-b");
  const mineB = await api("/shares/mine", {}, deviceB.token);
  assert(
    !mineB.body.data.items.some((entry) => entry.share_code === code),
    "device B should not see device A share",
  );

  console.log("9. update access mode");
  const updated = await api(
    `/shares/mine/${item.share_id}`,
    { method: "PATCH", body: JSON.stringify({ access_mode: "public_importable" }) },
    deviceA.token,
  );
  assert(updated.status === 200, `update failed: ${JSON.stringify(updated)}`);
  assert(updated.body.data.access_mode === "public_importable", "access mode not updated");

  console.log("10. revoke and restore");
  const revoked = await api(
    `/shares/mine/${item.share_id}/revoke`,
    { method: "POST" },
    deviceA.token,
  );
  assert(revoked.body.data.status === "revoked", "revoke failed");
  const blocked = await api(`/shares/${code}/preview`);
  assert(blocked.status === 403, `revoked preview should be 403, got ${blocked.status}`);
  const revokedPage = await fetch(`${BASE}/share/${code}`);
  assert(revokedPage.status === 404, `revoked share page should be 404, got ${revokedPage.status}`);
  const restored = await api(
    `/shares/mine/${item.share_id}/restore`,
    { method: "POST" },
    deviceA.token,
  );
  assert(restored.body.data.status === "active", "restore failed");

  console.log("11. continuation");
  const continuation = await api(`/shares/${code}/continuation`);
  assert(continuation.status === 200, `continuation failed: ${JSON.stringify(continuation)}`);
  assert(continuation.body.data.import_grant_id, "continuation missing grant");

  console.log("12. admin revoke device B");
  const revokedDevice = await api(
    "/api/v1/devices/revoke",
    { method: "POST", body: JSON.stringify({ device_id: deviceB.deviceId }) },
    ADMIN,
  );
  assert(revokedDevice.status === 200, `revoke device failed: ${JSON.stringify(revokedDevice)}`);
  const blockedDevice = await api("/shares/capabilities", {}, deviceB.token);
  assert(blockedDevice.status === 401, `revoked device should be 401, got ${blockedDevice.status}`);

  console.log("13. delete share");
  const deleted = await api(`/shares/mine/${item.share_id}`, { method: "DELETE" }, deviceA.token);
  assert(deleted.status === 200, `delete failed: ${JSON.stringify(deleted)}`);
  const gone = await api(`/shares/${code}/preview`);
  assert(gone.status === 404, `deleted preview should be 404, got ${gone.status}`);

  console.log("14. register relay device");
  const relayDevice = await api(
    "/api/v1/remote/device",
    { method: "POST", body: JSON.stringify({ device_mid: "smoke-device" }) },
    deviceA.token,
  );
  assert(
    relayDevice.body.code === 0,
    `register relay device failed: ${JSON.stringify(relayDevice.body)}`,
  );
  const deviceSid = relayDevice.body.data.device_sid;

  console.log("15. issue relay tokens");
  const deviceToken = await api(
    "/api/v1/remote/token",
    { method: "POST", body: JSON.stringify({ role: "device", device_sid: deviceSid }) },
    deviceA.token,
  );
  const terminalToken = await api(
    "/api/v1/remote/token",
    { method: "POST", body: JSON.stringify({ role: "terminal", device_sid: deviceSid }) },
    deviceA.token,
  );
  assert(deviceToken.body.code === 0, "device token failed");
  assert(terminalToken.body.code === 0, "terminal token failed");

  console.log("16. connect relay");
  const wsBase = BASE.replace(/^http/u, "ws");
  const deviceSocket = await openSocket(
    `${wsBase}/api/v1/remote/ws2?token=${encodeURIComponent(deviceToken.body.data.token)}&mid=smoke-device`,
  );
  deviceSocket.socket.send(
    JSON.stringify({ type: "auth_init", device_sid: deviceSid, meta: { platform: "node" } }),
  );
  await waitFor(deviceSocket.messages, (message) => message.type === "auth_ack");

  const terminalSocket = await openSocket(
    `${wsBase}/api/v1/remote/ws2?token=${encodeURIComponent(terminalToken.body.data.token)}&mid=smoke-terminal`,
  );
  terminalSocket.socket.send(
    JSON.stringify({ type: "auth_init", device_sid: deviceSid, meta: { platform: "web" } }),
  );
  await waitFor(terminalSocket.messages, (message) => message.type === "auth_ack");
  await waitFor(deviceSocket.messages, (message) => message.pair_status === "matched");

  console.log("17. forward data");
  terminalSocket.socket.send(
    JSON.stringify({ type: "data", payload: { kind: "ping", at: Date.now() } }),
  );
  const forwarded = await waitFor(
    deviceSocket.messages,
    (message) => message.type === "data" && message.payload?.kind === "ping",
  );
  assert(forwarded.payload.kind === "ping", "payload mismatch");

  deviceSocket.socket.close();
  terminalSocket.socket.close();

  console.log("18. daily quota");
  if (process.env.SMOKE_SKIP_QUOTA === "1") {
    console.log("   skipped (SMOKE_SKIP_QUOTA=1)");
  } else {
    const quotaDevice = await registerDevice("smoke-quota");
    let limited = false;
    for (let attempt = 1; attempt <= 25; attempt += 1) {
      const prepared = await api(
        "/shares/preparations",
        {
          method: "POST",
          body: JSON.stringify({
            client_request_id: `smoke-quota-${attempt}-${Date.now()}`,
            title: `Quota ${attempt}`,
            schema_version: 1,
            access_mode: "public_readonly",
            payload_sha256: sha256(JSON.stringify(rows)),
            artifact_count: 0,
            ttl_ms: 60 * 60 * 1000,
          }),
        },
        quotaDevice.token,
      );
      assert(prepared.status === 200, `quota prepare failed: ${JSON.stringify(prepared)}`);
      const confirmed = await api(
        `/shares/preparations/${prepared.body.data.preparation_id}/confirm`,
        {
          method: "POST",
          body: JSON.stringify({
            selected_product_turn_ids: ["turn-1"],
            projection: { rows },
            integrity: {
              projection_sha256: sha256(JSON.stringify(rows)),
              artifact_set_sha256: sha256("[]"),
            },
            disclosure_confirmation: {
              version: 1,
              accepted_at: Date.now(),
              acknowledged_no_secret_detection: true,
            },
          }),
        },
        quotaDevice.token,
      );
      if (confirmed.status === 429) {
        limited = true;
        break;
      }
      assert(confirmed.status === 200, `quota confirm failed: ${JSON.stringify(confirmed)}`);
    }
    assert(limited, "daily quota was not enforced within 25 shares");
    console.log("   quota enforced");
  }

  console.log("19. private share access");
  const privatePrepared = await api(
    "/shares/preparations",
    {
      method: "POST",
      body: JSON.stringify({
        client_request_id: `smoke-private-${Date.now()}`,
        title: "Private Share",
        schema_version: 1,
        access_mode: "private",
        payload_sha256: sha256(JSON.stringify(rows)),
        artifact_count: 0,
        ttl_ms: 60 * 60 * 1000,
      }),
    },
    deviceA.token,
  );
  assert(
    privatePrepared.status === 200,
    `private prepare failed: ${JSON.stringify(privatePrepared)}`,
  );
  const privateConfirmed = await api(
    `/shares/preparations/${privatePrepared.body.data.preparation_id}/confirm`,
    {
      method: "POST",
      body: JSON.stringify({
        selected_product_turn_ids: ["turn-1"],
        projection: { rows },
        integrity: {
          projection_sha256: sha256(JSON.stringify(rows)),
          artifact_set_sha256: sha256("[]"),
        },
        disclosure_confirmation: {
          version: 1,
          accepted_at: Date.now(),
          acknowledged_no_secret_detection: true,
        },
      }),
    },
    deviceA.token,
  );
  assert(
    privateConfirmed.status === 200,
    `private confirm failed: ${JSON.stringify(privateConfirmed)}`,
  );
  const privateCode = privateConfirmed.body.data.share_code;
  const anonymousPreview = await fetch(`${BASE}/shares/${privateCode}/preview`);
  assert(
    anonymousPreview.status === 401,
    `anonymous private preview should be 401, got ${anonymousPreview.status}`,
  );
  const ownerPreview = await api(`/shares/${privateCode}/preview`, {}, deviceA.token);
  assert(
    ownerPreview.status === 200,
    `owner private preview should be 200, got ${ownerPreview.status}`,
  );
  const deviceC = await registerDevice("smoke-private-other");
  const otherPreview = await api(`/shares/${privateCode}/preview`, {}, deviceC.token);
  assert(
    otherPreview.status === 404,
    `other device private preview should be 404, got ${otherPreview.status}`,
  );
  const privatePage = await fetch(`${BASE}/share/${privateCode}`);
  assert(privatePage.status === 404, `private share page should be 404, got ${privatePage.status}`);

  console.log("20. remote control protocol");
  const rcDevice = await registerDevice("smoke-remote-control");
  const rcRelay = await api(
    "/api/v1/remote/device",
    { method: "POST", body: JSON.stringify({ device_mid: rcDevice.deviceId }) },
    rcDevice.token,
  );
  assert(rcRelay.body.code === 0, `rc relay device failed: ${JSON.stringify(rcRelay.body)}`);
  const rcSid = rcRelay.body.data.device_sid;
  const rcDeviceToken = await api(
    "/api/v1/remote/token",
    { method: "POST", body: JSON.stringify({ role: "device", device_sid: rcSid }) },
    rcDevice.token,
  );
  const rcTerminalToken = await api(
    "/api/v1/remote/token",
    { method: "POST", body: JSON.stringify({ role: "terminal", device_sid: rcSid }) },
    rcDevice.token,
  );
  assert(rcDeviceToken.body.code === 0, "rc device token failed");
  assert(rcTerminalToken.body.code === 0, "rc terminal token failed");

  const rcDeviceSocket = await openSocket(
    `${wsBase}/api/v1/remote/ws2?token=${encodeURIComponent(
      rcDeviceToken.body.data.token,
    )}&mid=smoke-rc-device`,
  );
  rcDeviceSocket.socket.send(
    JSON.stringify({ type: "auth_init", device_sid: rcSid, meta: { platform: "node" } }),
  );
  await waitFor(rcDeviceSocket.messages, (message) => message.type === "auth_ack");

  rcDeviceSocket.socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.type !== "data") return;
    const payload = message.payload;
    let response = null;
    if (payload.type === "hello") {
      response = {
        type: "hello_ack",
        protocol: 1,
        device: { name: "smoke-device", platform: "node" },
        requestId: payload.requestId,
      };
    } else if (payload.type === "sessions.list") {
      response = {
        type: "sessions.list.result",
        requestId: payload.requestId,
        sessions: [
          {
            taskId: "task-1",
            title: "Smoke",
            workspacePath: "/tmp/smoke",
            updatedAt: Date.now(),
          },
        ],
      };
    } else if (payload.type === "session.read") {
      response = {
        type: "session.read.result",
        requestId: payload.requestId,
        taskId: payload.taskId,
        title: "Smoke",
        workspacePath: "/tmp/smoke",
        running: false,
        messages: [
          {
            role: "user",
            text: "hi",
            createdAt: Date.now(),
            attachments: [
              {
                ref: "attachment:smoke",
                fileName: "smoke.png",
                mime: "image/png",
                bytes: 3,
                index: 0,
                rowId: 1,
                entityId: "entity-1",
              },
            ],
          },
        ],
        pendingPermissions: [
          {
            requestId: "perm-1",
            toolName: "Bash",
            reason: "run smoke command",
            riskLevel: "medium",
            options: [
              { optionId: "allow_once", kind: "allow_once", name: "Allow once" },
              { optionId: "deny", kind: "deny", name: "Deny" },
            ],
          },
        ],
      };
    } else if (payload.type === "session.prompt") {
      response = { type: "session.prompt.result", requestId: payload.requestId, ok: true };
    } else if (payload.type === "attachment.read") {
      rcDeviceSocket.socket.send(
        JSON.stringify({
          type: "data",
          payload: {
            type: "attachment.read.chunk",
            requestId: payload.requestId,
            seq: 0,
            dataBase64: "AA",
            mediaType: "image/png",
            totalBytes: 3,
            done: false,
          },
        }),
      );
      response = {
        type: "attachment.read.chunk",
        requestId: payload.requestId,
        seq: 1,
        dataBase64: "AQ==",
        mediaType: "image/png",
        totalBytes: 3,
        done: true,
      };
    } else if (payload.type === "attachment.upload.begin") {
      response = { type: "attachment.upload.begin.result", requestId: payload.requestId, ok: true };
    } else if (payload.type === "attachment.upload.chunk") {
      response = {
        type: "attachment.upload.chunk.result",
        requestId: payload.requestId,
        nextChunkIndex: payload.chunkIndex + 1,
      };
    } else if (payload.type === "attachment.upload.commit") {
      response = { type: "attachment.upload.commit.result", requestId: payload.requestId, ok: true };
    } else if (payload.type === "permission.respond") {
      response = { type: "permission.respond.result", requestId: payload.requestId, ok: true };
    }
    if (response) {
      rcDeviceSocket.socket.send(JSON.stringify({ type: "data", payload: response }));
    }
  });

  const rcTerminalSocket = await openSocket(
    `${wsBase}/api/v1/remote/ws2?token=${encodeURIComponent(
      rcTerminalToken.body.data.token,
    )}&mid=smoke-rc-terminal`,
  );
  rcTerminalSocket.socket.send(
    JSON.stringify({ type: "auth_init", device_sid: rcSid, meta: { platform: "web" } }),
  );
  await waitFor(
    rcTerminalSocket.messages,
    (message) => message.type === "auth_ack" && message.pair_status === "matched",
  );

  const rcRequest = (type, payload = {}) => {
    const requestId = `rc-${type}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    rcTerminalSocket.socket.send(
      JSON.stringify({ type: "data", payload: { type, requestId, ...payload } }),
    );
    return waitFor(
      rcTerminalSocket.messages,
      (message) => message.type === "data" && message.payload?.requestId === requestId,
    );
  };

  const rcHello = await rcRequest("hello");
  assert(rcHello.payload.type === "hello_ack", "rc hello_ack missing");
  const rcList = await rcRequest("sessions.list");
  assert(rcList.payload.sessions.length === 1, "rc sessions mismatch");
  const rcRead = await rcRequest("session.read", { taskId: "task-1" });
  assert(rcRead.payload.messages.length === 1, "rc messages mismatch");
  assert(rcRead.payload.messages[0].attachments.length === 1, "rc attachments mismatch");
  assert(rcRead.payload.pendingPermissions.length === 1, "rc pending permissions mismatch");
  const rcPrompt = await rcRequest("session.prompt", { taskId: "task-1", text: "continue" });
  assert(rcPrompt.payload.ok === true, "rc prompt ack mismatch");

  const rcAttachmentRequestId = `rc-attachment-${Date.now()}`;
  rcTerminalSocket.socket.send(
    JSON.stringify({
      type: "data",
      payload: {
        type: "attachment.read",
        requestId: rcAttachmentRequestId,
        taskId: "task-1",
        ref: "attachment:smoke",
        mime: "image/png",
      },
    }),
  );
  const rcAttachmentDone = await waitFor(
    rcTerminalSocket.messages,
    (message) =>
      message.type === "data" &&
      message.payload?.requestId === rcAttachmentRequestId &&
      message.payload?.done === true,
  );
  const rcAttachmentChunks = rcTerminalSocket.messages.filter(
    (message) =>
      message.type === "data" && message.payload?.requestId === rcAttachmentRequestId,
  );
  assert(rcAttachmentChunks.length === 2, "rc attachment chunk count mismatch");
  assert(rcAttachmentDone.payload.dataBase64 === "AQ==", "rc attachment last chunk mismatch");

  const rcPermission = await rcRequest("permission.respond", {
    taskId: "task-1",
    permissionRequestId: "perm-1",
    optionId: "allow_once",
  });
  assert(rcPermission.payload.ok === true, "rc permission ack mismatch");

  const rcUploadBegin = await rcRequest("attachment.upload.begin", {
    taskId: "task-1",
    uploadId: "u-smoke",
    fileName: "a.txt",
    mime: "text/plain",
    totalBytes: 3,
    totalChunks: 1,
    checksum: `sha256:${"0".repeat(64)}`,
  });
  assert(rcUploadBegin.payload.ok === true, "rc upload begin mismatch");
  const rcUploadChunk = await rcRequest("attachment.upload.chunk", {
    taskId: "task-1",
    uploadId: "u-smoke",
    chunkIndex: 0,
    dataBase64: "YWJj",
  });
  assert(rcUploadChunk.payload.nextChunkIndex === 1, "rc upload chunk mismatch");
  const rcUploadCommit = await rcRequest("attachment.upload.commit", {
    taskId: "task-1",
    uploadId: "u-smoke",
  });
  assert(rcUploadCommit.payload.ok === true, "rc upload commit mismatch");

  console.log("21. relay replaces old device with KICKED");
  const rcDeviceToken2 = await api(
    "/api/v1/remote/token",
    { method: "POST", body: JSON.stringify({ role: "device", device_sid: rcSid }) },
    rcDevice.token,
  );
  const rcDeviceSocket2 = await openSocket(
    `${wsBase}/api/v1/remote/ws2?token=${encodeURIComponent(
      rcDeviceToken2.body.data.token,
    )}&mid=smoke-rc-device-2`,
  );
  rcDeviceSocket2.socket.send(
    JSON.stringify({ type: "auth_init", device_sid: rcSid, meta: { platform: "node" } }),
  );
  await waitFor(rcDeviceSocket2.messages, (message) => message.type === "auth_ack");
  const kicked = await waitFor(
    rcDeviceSocket.messages,
    (message) => message.type === "error" && message.code === "KICKED",
  );
  assert(kicked.code === "KICKED", "old device should receive KICKED");

  rcDeviceSocket.socket.close();
  rcDeviceSocket2.socket.close();
  rcTerminalSocket.socket.close();

  console.log("22. relay token ttl options");
  const defaultTtl = await api(
    "/api/v1/remote/token",
    { method: "POST", body: JSON.stringify({ role: "terminal", device_sid: rcSid }) },
    rcDevice.token,
  );
  assert(defaultTtl.body.code === 0, "default ttl token failed");
  assert(defaultTtl.body.data.expires_in === 3600, "default ttl should be 1 hour");
  const weekTtl = await api(
    "/api/v1/remote/token",
    {
      method: "POST",
      body: JSON.stringify({ role: "terminal", device_sid: rcSid, ttl_ms: 7 * 24 * 60 * 60 * 1000 }),
    },
    rcDevice.token,
  );
  assert(weekTtl.body.code === 0, `7d ttl token failed: ${JSON.stringify(weekTtl.body)}`);
  assert(weekTtl.body.data.expires_in === 7 * 24 * 60 * 60, "7d ttl mismatch");
  const overLimitTtl = await api(
    "/api/v1/remote/token",
    {
      method: "POST",
      body: JSON.stringify({
        role: "terminal",
        device_sid: rcSid,
        ttl_ms: 8 * 24 * 60 * 60 * 1000,
      }),
    },
    rcDevice.token,
  );
  assert(overLimitTtl.body.code !== 0, "over-limit ttl should be rejected");
  const tooShortTtl = await api(
    "/api/v1/remote/token",
    { method: "POST", body: JSON.stringify({ role: "terminal", device_sid: rcSid, ttl_ms: 1000 }) },
    rcDevice.token,
  );
  assert(tooShortTtl.body.code !== 0, "too-short ttl should be rejected");

  console.log("\nSMOKE PASS");
}

main().catch((error) => {
  console.error("\nSMOKE FAIL:", error.message);
  process.exitCode = 1;
});
