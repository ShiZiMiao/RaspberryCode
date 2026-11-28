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
  const rows = [
    { kind: "user", text: "hello from cloudflare" },
    { kind: "assistant", text: "share contract smoke" },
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
  assert(preview.body.data.rows.length === 2, "preview rows mismatch");
  assert(preview.body.data.artifacts.length === 0, "preview artifacts should be empty");

  console.log("6. render share page");
  const page = await fetch(`${BASE}/share/${code}`);
  const pageHtml = await page.text();
  assert(pageHtml.includes("Cloudflare Share Contract"), "share page missing title");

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
  const deleted = await api(
    `/shares/mine/${item.share_id}`,
    { method: "DELETE" },
    deviceA.token,
  );
  assert(deleted.status === 200, `delete failed: ${JSON.stringify(deleted)}`);
  const gone = await api(`/shares/${code}/preview`);
  assert(gone.status === 404, `deleted preview should be 404, got ${gone.status}`);

  console.log("14. register relay device");
  const relayDevice = await api(
    "/api/v1/remote/device",
    { method: "POST", body: JSON.stringify({ device_mid: "smoke-device" }) },
    deviceA.token,
  );
  assert(relayDevice.body.code === 0, `register relay device failed: ${JSON.stringify(relayDevice.body)}`);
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
  console.log("\nSMOKE PASS");
}

main().catch((error) => {
  console.error("\nSMOKE FAIL:", error.message);
  process.exitCode = 1;
});
