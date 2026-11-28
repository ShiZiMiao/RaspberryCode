import { signRelayToken, verifyRelayToken } from "./auth";
import { RelayRoom } from "./relay";

export { RelayRoom };

interface Env {
  DB: D1Database;
  RELAY: DurableObjectNamespace;
  AUTH_TOKEN: string;
  REGISTRATION_TOKEN: string;
  TOKEN_SECRET: string;
}

const SHARE_SCHEMA_VERSION = 1;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const DEFAULT_TTL_MS = 7 * DAY_MS;
const MIN_TTL_MS = HOUR_MS;
const MAX_TTL_MS = 30 * DAY_MS;
const MAX_ROWS = 5000;
const MAX_PAYLOAD_BYTES = 5 * 1024 * 1024;
const MANAGE_PAGE_SIZE = 20;
const DAILY_SHARE_LIMIT = 20;
const ACCESS_MODES = ["private", "public_readonly", "public_importable"] as const;
type AccessMode = (typeof ACCESS_MODES)[number];

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type, x-request-id",
  "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "access-control-expose-headers": "x-request-id",
};

function requestIdOf(request: Request): string | null {
  const value = request.headers.get("x-request-id")?.trim();
  return value && /^[A-Za-z0-9._:-]{1,128}$/u.test(value) ? value : null;
}

function json(request: Request, data: unknown, status = 200): Response {
  const headers = new Headers({ ...JSON_HEADERS, ...CORS_HEADERS });
  const requestId = requestIdOf(request);
  if (requestId) headers.set("x-request-id", requestId);
  return new Response(JSON.stringify(data), { status, headers });
}

function success(request: Request, data: unknown): Response {
  return json(request, { code: 0, msg: "ok", data });
}

function apiError(
  request: Request,
  status: number,
  code: number,
  msg: string,
  data?: unknown,
): Response {
  const requestId = requestIdOf(request);
  return json(
    request,
    { code, msg, ...(requestId ? { logid: requestId } : {}), ...(data === undefined ? {} : { data }) },
    status,
  );
}

function html(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...CORS_HEADERS },
  });
}

function authorized(request: Request, env: Env): boolean {
  return request.headers.get("authorization") === `Bearer ${env.AUTH_TOKEN}`;
}

function requireAdmin(request: Request, env: Env): Response | null {
  return authorized(request, env)
    ? null
    : apiError(request, 401, 3201, "admin authentication required");
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function startOfUtcDay(now: number): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

interface DeviceRow {
  device_id: string;
  secret_hash: string;
  name: string | null;
  created_at: number;
  revoked: number;
  daily_share_count: number;
  daily_reset_at: number;
}

function parseDeviceToken(request: Request): { deviceId: string; secret: string } | null {
  const auth = request.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return null;
  const token = auth.slice("Bearer ".length).trim();
  const separator = token.indexOf(".");
  if (separator <= 0 || separator === token.length - 1) return null;
  return { deviceId: token.slice(0, separator), secret: token.slice(separator + 1) };
}

async function authenticateDevice(request: Request, env: Env): Promise<DeviceRow | null> {
  const parsed = parseDeviceToken(request);
  if (!parsed) return null;
  const device = await env.DB.prepare("SELECT * FROM share_devices WHERE device_id = ?")
    .bind(parsed.deviceId)
    .first<DeviceRow>();
  if (!device || device.revoked) return null;
  const hash = await sha256Hex(parsed.secret);
  return hash === device.secret_hash ? device : null;
}

type ShareAuth = { kind: "admin" } | { kind: "device"; device: DeviceRow };

async function requireShareAuth(request: Request, env: Env): Promise<ShareAuth | Response> {
  if (authorized(request, env)) return { kind: "admin" };
  const device = await authenticateDevice(request, env);
  if (device) return { kind: "device", device };
  return apiError(request, 401, 3201, "authentication required");
}

async function consumeShareQuota(
  request: Request,
  env: Env,
  auth: ShareAuth,
): Promise<Response | null> {
  if (auth.kind === "admin") return null;
  const device = auth.device;
  const now = Date.now();
  const dayStart = startOfUtcDay(now);
  const count = device.daily_reset_at < dayStart ? 0 : device.daily_share_count;
  if (count >= DAILY_SHARE_LIMIT) {
    return apiError(request, 429, 3002, "daily share limit reached");
  }
  await env.DB.prepare(
    "UPDATE share_devices SET daily_share_count = ?, daily_reset_at = ? WHERE device_id = ?",
  )
    .bind(count + 1, dayStart, device.device_id)
    .run();
  return null;
}

function randomCode(length = 12): string {
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

async function readJson<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new Error("invalid json body");
  }
}

function isSha256(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
}

function isAccessMode(value: unknown): value is AccessMode {
  return typeof value === "string" && (ACCESS_MODES as readonly string[]).includes(value);
}

function shareUrl(request: Request, code: string): string {
  return `${new URL(request.url).origin}/share/${code}`;
}

interface ShareRecordRow {
  id: string;
  code: string;
  title: string;
  access_mode: string;
  status: string;
  created_at: number;
  expires_at: number;
  source_session_id: string | null;
  schema_version: number;
  rows_json: string;
  content_blocks_json: string | null;
  integrity_json: string;
  selected_product_turn_ids_json: string;
  client_request_id: string | null;
  payload_sha256: string;
  artifact_count: number;
  owner_device_id: string | null;
}

interface PreparationRow {
  id: string;
  client_request_id: string;
  title: string;
  access_mode: string;
  expires_at: number;
  source_session_id: string | null;
  payload_sha256: string;
  artifact_count: number;
  created_at: number;
  confirmed_share_id: string | null;
  owner_device_id: string | null;
}

function managedItem(request: Request, row: ShareRecordRow) {
  return {
    share_id: row.id,
    share_code: row.code,
    share_url: shareUrl(request, row.code),
    title: row.title,
    access_mode: row.access_mode,
    status: row.status,
    created_at: row.created_at,
    expires_at: row.expires_at,
    ...(row.source_session_id ? { source_session_id: row.source_session_id } : {}),
  };
}

async function findShareByCode(env: Env, code: string): Promise<ShareRecordRow | null> {
  return env.DB.prepare("SELECT * FROM share_records WHERE code = ?")
    .bind(code)
    .first<ShareRecordRow>();
}

async function findShareById(env: Env, id: string): Promise<ShareRecordRow | null> {
  return env.DB.prepare("SELECT * FROM share_records WHERE id = ?")
    .bind(id)
    .first<ShareRecordRow>();
}

async function findPreparation(env: Env, id: string): Promise<PreparationRow | null> {
  return env.DB.prepare("SELECT * FROM share_preparations WHERE id = ?")
    .bind(id)
    .first<PreparationRow>();
}

function capabilities() {
  return {
    schema_version: SHARE_SCHEMA_VERSION,
    ttl_ms: DEFAULT_TTL_MS,
    min_ttl_ms: MIN_TTL_MS,
    max_ttl_ms: MAX_TTL_MS,
    max_rows: MAX_ROWS,
    max_payload_bytes: MAX_PAYLOAD_BYTES,
    max_artifact_count: 0,
    max_artifact_bytes: 1,
    max_total_artifact_bytes: 1,
    access_modes: [...ACCESS_MODES],
    allowed_artifacts: [],
  };
}

async function createPreparation(request: Request, env: Env): Promise<Response> {
  const auth = await requireShareAuth(request, env);
  if (auth instanceof Response) return auth;
  const ownerDeviceId = auth.kind === "device" ? auth.device.device_id : null;
  const body = await readJson<Record<string, unknown>>(request);
  if (body.schema_version !== SHARE_SCHEMA_VERSION) {
    return apiError(request, 400, 3203, "unsupported schema version");
  }
  if (typeof body.client_request_id !== "string" || !body.client_request_id.trim()) {
    return apiError(request, 400, 3204, "client_request_id is required");
  }
  if (typeof body.title !== "string" || !body.title.trim()) {
    return apiError(request, 400, 3204, "title is required");
  }
  if (!isAccessMode(body.access_mode)) {
    return apiError(request, 400, 3204, "invalid access_mode");
  }
  if (!isSha256(body.payload_sha256)) {
    return apiError(request, 400, 3204, "invalid payload_sha256");
  }
  if (body.artifact_count !== 0) {
    return apiError(request, 400, 3208, "artifacts are not supported");
  }
  const ttlMs = body.ttl_ms === undefined ? DEFAULT_TTL_MS : Number(body.ttl_ms);
  if (!Number.isInteger(ttlMs) || ttlMs < MIN_TTL_MS || ttlMs > MAX_TTL_MS) {
    return apiError(request, 400, 3204, "invalid ttl_ms");
  }
  const sourceSessionId =
    typeof body.source_session_id === "string" && body.source_session_id.trim()
      ? body.source_session_id.trim()
      : null;

  const existing = await env.DB.prepare(
    "SELECT * FROM share_preparations WHERE client_request_id = ?",
  )
    .bind(body.client_request_id.trim())
    .first<PreparationRow>();
  if (existing) {
    if (auth.kind === "device" && existing.owner_device_id !== ownerDeviceId) {
      return apiError(request, 409, 3204, "client_request_id belongs to another device");
    }
    if (existing.confirmed_share_id) {
      const share = await findShareById(env, existing.confirmed_share_id);
      if (share) {
        return success(request, {
          status: "confirmed",
          preparation_id: existing.id,
          access_mode: existing.access_mode,
          expires_at: existing.expires_at,
          share: {
            share_code: share.code,
            share_url: shareUrl(request, share.code),
            access_mode: share.access_mode,
            expires_at: share.expires_at,
          },
        });
      }
    }
    return success(request, {
      status: "preparing",
      preparation_id: existing.id,
      access_mode: existing.access_mode,
      expires_at: existing.expires_at,
    });
  }

  const id = crypto.randomUUID();
  const createdAt = Date.now();
  const expiresAt = createdAt + ttlMs;
  await env.DB.prepare(
    `INSERT INTO share_preparations
      (id, client_request_id, title, access_mode, expires_at, source_session_id,
       payload_sha256, artifact_count, created_at, confirmed_share_id, owner_device_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?)`,
  )
    .bind(
      id,
      body.client_request_id.trim(),
      body.title.trim(),
      body.access_mode,
      expiresAt,
      sourceSessionId,
      body.payload_sha256,
      createdAt,
      ownerDeviceId,
    )
    .run();
  return success(request, {
    status: "preparing",
    preparation_id: id,
    access_mode: body.access_mode,
    expires_at: expiresAt,
  });
}

async function confirmPreparation(
  request: Request,
  env: Env,
  preparationId: string,
): Promise<Response> {
  const auth = await requireShareAuth(request, env);
  if (auth instanceof Response) return auth;
  const preparation = await findPreparation(env, preparationId);
  if (!preparation) return apiError(request, 404, 3211, "preparation not found");
  if (auth.kind === "device" && preparation.owner_device_id !== auth.device.device_id) {
    return apiError(request, 404, 3211, "preparation not found");
  }
  if (preparation.confirmed_share_id) {
    const existing = await findShareById(env, preparation.confirmed_share_id);
    if (existing) {
      return success(request, {
        share_code: existing.code,
        share_url: shareUrl(request, existing.code),
        access_mode: existing.access_mode,
        expires_at: existing.expires_at,
      });
    }
  }
  if (preparation.expires_at <= Date.now()) {
    return apiError(request, 410, 3212, "preparation expired");
  }

  const body = await readJson<Record<string, unknown>>(request);
  const projection = body.projection as Record<string, unknown> | undefined;
  const rows = projection?.rows;
  if (!Array.isArray(rows) || rows.length === 0) {
    return apiError(request, 400, 3204, "projection.rows is required");
  }
  if (rows.length > MAX_ROWS) {
    return apiError(request, 413, 3209, "too many rows", {
      rule: "max_rows",
      actual: rows.length,
      limit: MAX_ROWS,
    });
  }
  const contentBlocks = projection?.content_blocks;
  if (contentBlocks !== undefined && !Array.isArray(contentBlocks)) {
    return apiError(request, 400, 3204, "projection.content_blocks must be an array");
  }
  const integrity = body.integrity as Record<string, unknown> | undefined;
  if (!integrity || !isSha256(integrity.projection_sha256) || !isSha256(integrity.artifact_set_sha256)) {
    return apiError(request, 400, 3204, "invalid integrity");
  }
  if (integrity.content_blocks_sha256 !== undefined && !isSha256(integrity.content_blocks_sha256)) {
    return apiError(request, 400, 3204, "invalid content_blocks_sha256");
  }
  const disclosure = body.disclosure_confirmation as Record<string, unknown> | undefined;
  if (
    !disclosure ||
    disclosure.version !== 1 ||
    disclosure.acknowledged_no_secret_detection !== true ||
    typeof disclosure.accepted_at !== "number"
  ) {
    return apiError(request, 400, 3206, "disclosure confirmation required");
  }
  const selectedTurnIds = body.selected_product_turn_ids;
  if (
    !Array.isArray(selectedTurnIds) ||
    selectedTurnIds.length === 0 ||
    !selectedTurnIds.every((value) => typeof value === "string" && value.trim())
  ) {
    return apiError(request, 400, 3204, "selected_product_turn_ids is required");
  }

  const payloadBytes = new TextEncoder().encode(JSON.stringify(body)).byteLength;
  if (payloadBytes > MAX_PAYLOAD_BYTES) {
    return apiError(request, 413, 3209, "payload too large", {
      rule: "max_payload_bytes",
      actual: payloadBytes,
      limit: MAX_PAYLOAD_BYTES,
    });
  }

  const quotaError = await consumeShareQuota(request, env, auth);
  if (quotaError) return quotaError;

  const id = crypto.randomUUID();
  let code = randomCode();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const clash = await findShareByCode(env, code);
    if (!clash) break;
    code = randomCode();
  }
  const createdAt = Date.now();
  await env.DB.prepare(
    `INSERT INTO share_records
      (id, code, title, access_mode, status, created_at, expires_at, source_session_id,
       schema_version, rows_json, content_blocks_json, integrity_json,
       selected_product_turn_ids_json, client_request_id, payload_sha256, artifact_count,
       owner_device_id)
     VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
  )
    .bind(
      id,
      code,
      preparation.title,
      preparation.access_mode,
      createdAt,
      preparation.expires_at,
      preparation.source_session_id,
      SHARE_SCHEMA_VERSION,
      JSON.stringify(rows),
      contentBlocks === undefined ? null : JSON.stringify(contentBlocks),
      JSON.stringify(integrity),
      JSON.stringify(selectedTurnIds),
      preparation.client_request_id,
      preparation.payload_sha256,
      preparation.owner_device_id,
    )
    .run();
  await env.DB.prepare("UPDATE share_preparations SET confirmed_share_id = ? WHERE id = ?")
    .bind(id, preparation.id)
    .run();
  return success(request, {
    share_code: code,
    share_url: shareUrl(request, code),
    access_mode: preparation.access_mode,
    expires_at: preparation.expires_at,
  });
}

function shareUnavailable(request: Request, row: ShareRecordRow | null): Response | null {
  if (!row) return apiError(request, 404, 3211, "share not found");
  if (row.status === "revoked") return apiError(request, 403, 3218, "share revoked");
  if (row.expires_at <= Date.now()) return apiError(request, 410, 3212, "share expired");
  return null;
}

async function previewShare(request: Request, env: Env, code: string): Promise<Response> {
  const row = await findShareByCode(env, code);
  const unavailable = shareUnavailable(request, row);
  if (unavailable) return unavailable;
  const record = row as ShareRecordRow;
  return success(request, {
    schema_version: record.schema_version,
    share: {
      title: record.title,
      access_mode: record.access_mode,
      created_at: record.created_at,
      expires_at: record.expires_at,
    },
    rows: JSON.parse(record.rows_json),
    ...(record.content_blocks_json
      ? { content_blocks: JSON.parse(record.content_blocks_json) }
      : {}),
    artifacts: [],
    integrity: JSON.parse(record.integrity_json),
  });
}

async function continuationShare(request: Request, env: Env, code: string): Promise<Response> {
  const row = await findShareByCode(env, code);
  const unavailable = shareUnavailable(request, row);
  if (unavailable) return unavailable;
  const record = row as ShareRecordRow;
  return success(request, {
    schema_version: record.schema_version,
    import_grant_id: crypto.randomUUID(),
    import_grant_expires_at: Date.now() + 10 * 60 * 1000,
    share: {
      share_id: record.id,
      title: record.title,
      access_mode: record.access_mode,
      created_at: record.created_at,
      expires_at: record.expires_at,
    },
    rows: JSON.parse(record.rows_json),
    ...(record.content_blocks_json
      ? { content_blocks: JSON.parse(record.content_blocks_json) }
      : {}),
    artifacts: [],
    integrity: JSON.parse(record.integrity_json),
  });
}

function encodeCursor(row: ShareRecordRow): string {
  return btoa(`${row.created_at}:${row.id}`)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
}

function decodeCursor(value: string | null): { createdAt: number; id: string } | null {
  if (!value) return null;
  try {
    const padded = value.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
    const [createdAt, id] = atob(padded).split(":");
    const parsed = Number(createdAt);
    if (!Number.isInteger(parsed) || !id) return null;
    return { createdAt: parsed, id };
  } catch {
    return null;
  }
}

async function listMine(request: Request, env: Env): Promise<Response> {
  const auth = await requireShareAuth(request, env);
  if (auth instanceof Response) return auth;
  const ownerFilter = auth.kind === "device" ? "owner_device_id = ? AND " : "";
  const ownerArgs = auth.kind === "device" ? [auth.device.device_id] : [];
  const url = new URL(request.url);
  const cursor = decodeCursor(url.searchParams.get("cursor"));
  const result = cursor
    ? await env.DB.prepare(
        `SELECT * FROM share_records
         WHERE ${ownerFilter}(created_at < ? OR (created_at = ? AND id < ?))
         ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
        .bind(...ownerArgs, cursor.createdAt, cursor.createdAt, cursor.id, MANAGE_PAGE_SIZE + 1)
        .all<ShareRecordRow>()
    : await env.DB.prepare(
        `SELECT * FROM share_records
         WHERE ${ownerFilter}1 = 1
         ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
        .bind(...ownerArgs, MANAGE_PAGE_SIZE + 1)
        .all<ShareRecordRow>();
  const rows = result.results ?? [];
  const page = rows.slice(0, MANAGE_PAGE_SIZE);
  return success(request, {
    items: page.map((row) => managedItem(request, row)),
    ...(rows.length > MANAGE_PAGE_SIZE ? { next_cursor: encodeCursor(page[page.length - 1]!) } : {}),
  });
}

async function updateManaged(request: Request, env: Env, id: string): Promise<Response> {
  const auth = await requireShareAuth(request, env);
  if (auth instanceof Response) return auth;
  const row = await findShareById(env, id);
  if (!row) return apiError(request, 404, 3211, "share not found");
  if (auth.kind === "device" && row.owner_device_id !== auth.device.device_id) {
    return apiError(request, 404, 3211, "share not found");
  }
  const body = await readJson<Record<string, unknown>>(request);
  const hasAccessMode = body.access_mode !== undefined;
  const hasTtl = body.ttl_ms !== undefined;
  if (!hasAccessMode && !hasTtl) {
    return apiError(request, 400, 3204, "at least one field is required");
  }
  if (hasAccessMode && !isAccessMode(body.access_mode)) {
    return apiError(request, 400, 3204, "invalid access_mode");
  }
  let expiresAt = row.expires_at;
  if (hasTtl) {
    const ttlMs = Number(body.ttl_ms);
    if (!Number.isInteger(ttlMs) || ttlMs < MIN_TTL_MS || ttlMs > MAX_TTL_MS) {
      return apiError(request, 400, 3204, "invalid ttl_ms");
    }
    expiresAt = Date.now() + ttlMs;
  }
  await env.DB.prepare("UPDATE share_records SET access_mode = ?, expires_at = ? WHERE id = ?")
    .bind(hasAccessMode ? body.access_mode : row.access_mode, expiresAt, id)
    .run();
  const updated = await findShareById(env, id);
  return success(request, managedItem(request, updated as ShareRecordRow));
}

async function setManagedStatus(
  request: Request,
  env: Env,
  id: string,
  status: "active" | "revoked",
): Promise<Response> {
  const auth = await requireShareAuth(request, env);
  if (auth instanceof Response) return auth;
  const row = await findShareById(env, id);
  if (!row) return apiError(request, 404, 3211, "share not found");
  if (auth.kind === "device" && row.owner_device_id !== auth.device.device_id) {
    return apiError(request, 404, 3211, "share not found");
  }
  await env.DB.prepare("UPDATE share_records SET status = ? WHERE id = ?").bind(status, id).run();
  const updated = await findShareById(env, id);
  return success(request, managedItem(request, updated as ShareRecordRow));
}

async function deleteManaged(request: Request, env: Env, id: string): Promise<Response> {
  const auth = await requireShareAuth(request, env);
  if (auth instanceof Response) return auth;
  const row = await findShareById(env, id);
  if (!row) return apiError(request, 404, 3211, "share not found");
  if (auth.kind === "device" && row.owner_device_id !== auth.device.device_id) {
    return apiError(request, 404, 3211, "share not found");
  }
  await env.DB.prepare("DELETE FROM share_records WHERE id = ?").bind(id).run();
  return success(request, {});
}

async function sharePage(code: string, env: Env): Promise<Response> {
  const row = await findShareByCode(env, code);
  if (!row || row.status === "revoked" || row.expires_at <= Date.now()) {
    return html(
      `<!doctype html><meta charset="utf-8"><title>分享不存在</title>
       <main style="font-family:system-ui;max-width:720px;margin:80px auto;padding:0 24px">
       <h1>分享不存在、已撤销或已过期</h1><p>code: ${escapeHtml(code)}</p></main>`,
      404,
    );
  }
  let rows: unknown = [];
  try {
    rows = JSON.parse(row.rows_json);
  } catch {
    rows = [];
  }
  return html(`<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(row.title)}</title>
<main style="font-family:system-ui;max-width:900px;margin:48px auto;padding:0 24px;line-height:1.7">
  <h1>${escapeHtml(row.title)}</h1>
  <p style="color:#666;font-size:13px">${escapeHtml(row.access_mode)} · ${new Date(row.created_at).toLocaleString()}</p>
  <pre style="white-space:pre-wrap;word-break:break-word;background:#f6f8fa;padding:16px;border-radius:8px">${escapeHtml(JSON.stringify(rows, null, 2))}</pre>
  <p style="color:#666;font-size:13px">RaspberryCode Share · ${escapeHtml(code)}</p>
</main>
</html>`);
}

async function registerShareDevice(request: Request, env: Env): Promise<Response> {
  if (request.headers.get("authorization") !== `Bearer ${env.REGISTRATION_TOKEN}`) {
    return apiError(request, 401, 3201, "registration token required");
  }
  const body = await readJson<{
    device_id?: string;
    device_secret_hash?: string;
    name?: string;
  }>(request);
  const deviceId = body.device_id?.trim();
  const secretHash = body.device_secret_hash?.trim();
  if (!deviceId || !/^[A-Za-z0-9._:-]{1,128}$/u.test(deviceId)) {
    return apiError(request, 400, 3204, "invalid device_id");
  }
  if (!isSha256(secretHash)) {
    return apiError(request, 400, 3204, "invalid device_secret_hash");
  }
  const existing = await env.DB.prepare("SELECT * FROM share_devices WHERE device_id = ?")
    .bind(deviceId)
    .first<DeviceRow>();
  if (existing) {
    if (existing.secret_hash !== secretHash) {
      return apiError(request, 409, 3204, "device already registered with a different secret");
    }
    return success(request, { device_id: deviceId, registered_at: existing.created_at });
  }
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO share_devices
      (device_id, secret_hash, name, created_at, revoked, daily_share_count, daily_reset_at)
     VALUES (?, ?, ?, ?, 0, 0, ?)`,
  )
    .bind(deviceId, secretHash, body.name?.trim() || null, now, startOfUtcDay(now))
    .run();
  return success(request, { device_id: deviceId, registered_at: now });
}

async function listShareDevices(request: Request, env: Env): Promise<Response> {
  const adminError = requireAdmin(request, env);
  if (adminError) return adminError;
  const result = await env.DB.prepare(
    `SELECT device_id, name, created_at, revoked, daily_share_count
     FROM share_devices ORDER BY created_at DESC`,
  ).all();
  return success(request, { items: result.results ?? [] });
}

async function revokeShareDevice(request: Request, env: Env): Promise<Response> {
  const adminError = requireAdmin(request, env);
  if (adminError) return adminError;
  const body = await readJson<{ device_id?: string }>(request);
  const deviceId = body.device_id?.trim();
  if (!deviceId) return apiError(request, 400, 3204, "device_id is required");
  await env.DB.prepare("UPDATE share_devices SET revoked = 1 WHERE device_id = ?")
    .bind(deviceId)
    .run();
  return success(request, { device_id: deviceId, revoked: true });
}

async function registerDevice(request: Request, env: Env): Promise<Response> {
  const auth = await requireShareAuth(request, env);
  if (auth instanceof Response) return auth;
  const body = await readJson<{ device_mid?: string }>(request);
  const deviceMid = body.device_mid?.trim();
  if (!deviceMid) return json(request, { code: 1, msg: "device_mid is required", data: null });
  const existing = await env.DB.prepare("SELECT device_sid FROM devices WHERE device_mid = ?")
    .bind(deviceMid)
    .first<{ device_sid: string }>();
  const deviceSid = existing?.device_sid ?? crypto.randomUUID();
  const createdAt = Date.now();
  if (existing) {
    await env.DB.prepare("UPDATE devices SET last_seen_at = ? WHERE device_sid = ?")
      .bind(createdAt, deviceSid)
      .run();
  } else {
    await env.DB.prepare(
      "INSERT INTO devices (device_sid, device_mid, created_at, last_seen_at) VALUES (?, ?, ?, ?)",
    )
      .bind(deviceSid, deviceMid, createdAt, createdAt)
      .run();
  }
  return json(request, {
    code: 0,
    msg: "ok",
    data: {
      device_sid: deviceSid,
      device_mid: deviceMid,
      online: false,
      created_at: Math.floor(createdAt / 1000),
      meta: {},
    },
  });
}

async function listDevices(request: Request, env: Env): Promise<Response> {
  const auth = await requireShareAuth(request, env);
  if (auth instanceof Response) return auth;
  const result = await env.DB.prepare(
    "SELECT device_sid, device_mid, created_at FROM devices ORDER BY created_at DESC",
  ).all();
  return json(request, { code: 0, msg: "ok", data: result.results ?? [] });
}

async function issueToken(request: Request, env: Env): Promise<Response> {
  const auth = await requireShareAuth(request, env);
  if (auth instanceof Response) return auth;
  const body = await readJson<{ role?: string; device_sid?: string }>(request);
  const role = body.role === "device" || body.role === "terminal" ? body.role : null;
  const deviceSid = body.device_sid?.trim();
  if (!role || !deviceSid) {
    return json(request, { code: 1, msg: "role and device_sid are required", data: null });
  }
  const expiresIn = 3600;
  const token = await signRelayToken(
    { role, sid: deviceSid, exp: Math.floor(Date.now() / 1000) + expiresIn },
    env.TOKEN_SECRET,
  );
  return json(request, { code: 0, msg: "ok", data: { token, expires_in: expiresIn } });
}

async function relayWebSocket(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const token = url.searchParams.get("token") ?? "";
  const payload = await verifyRelayToken(token, env.TOKEN_SECRET);
  if (!payload) return new Response("invalid token", { status: 401 });
  const headers = new Headers(request.headers);
  headers.set("x-relay-role", payload.role);
  headers.set("x-device-sid", payload.sid);
  const id = env.RELAY.idFromName(payload.sid);
  return env.RELAY.get(id).fetch(new Request(request, { headers }));
}

function landingPage(): string {
  return `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>RaspberryCode Cloudflare PoC</title>
<main style="font-family:system-ui;max-width:760px;margin:64px auto;padding:0 24px;line-height:1.8">
  <h1>RaspberryCode Cloudflare PoC</h1>
  <p>分享 API 与远控 relay 的最小验证。</p>
  <ul>
    <li><a href="/remote">远控测试页</a></li>
    <li><code>GET /shares/capabilities</code></li>
    <li><code>POST /shares/preparations</code></li>
    <li><code>POST /shares/preparations/:id/confirm</code></li>
    <li><code>GET /shares/:code/preview</code></li>
    <li><code>GET /shares/mine</code></li>
    <li><code>POST /api/v1/remote/device</code></li>
    <li><code>POST /api/v1/remote/token</code></li>
    <li><code>GET /api/v1/remote/ws2?token=...&amp;mid=...</code></li>
  </ul>
</main></html>`;
}

function remotePage(): string {
  return `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>远控 relay 测试</title>
<main style="font-family:system-ui;max-width:760px;margin:40px auto;padding:0 24px;line-height:1.7">
  <h1>远控 relay 测试（terminal）</h1>
  <label>AUTH_TOKEN<br><input id="auth" value="dev-token-change-me" style="width:100%"></label>
  <label>device_sid<br><input id="sid" placeholder="先调用 /api/v1/remote/device 获取" style="width:100%"></label>
  <p><button id="connect">连接</button> <button id="send">发送 ping</button></p>
  <pre id="log" style="background:#f6f8fa;padding:12px;border-radius:8px;min-height:160px"></pre>
<script>
const log = (line) => { document.getElementById("log").textContent += line + "\\n"; };
let socket;
document.getElementById("connect").onclick = async () => {
  const auth = document.getElementById("auth").value.trim();
  const sid = document.getElementById("sid").value.trim();
  const res = await fetch("/api/v1/remote/token", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + auth },
    body: JSON.stringify({ role: "terminal", device_sid: sid }),
  });
  const body = await res.json();
  if (body.code !== 0) { log("token error: " + JSON.stringify(body)); return; }
  const wsUrl = (location.protocol === "https:" ? "wss://" : "ws://") + location.host +
    "/api/v1/remote/ws2?token=" + encodeURIComponent(body.data.token) + "&mid=web-test";
  socket = new WebSocket(wsUrl);
  socket.onopen = () => {
    log("ws open");
    socket.send(JSON.stringify({ type: "auth_init", device_sid: sid, meta: { platform: "web", name: "test" } }));
  };
  socket.onmessage = (event) => log("recv: " + event.data);
  socket.onclose = () => log("ws closed");
  socket.onerror = () => log("ws error");
};
document.getElementById("send").onclick = () => {
  if (!socket || socket.readyState !== WebSocket.OPEN) { log("not connected"); return; }
  socket.send(JSON.stringify({ type: "data", payload: { kind: "ping", at: Date.now() } }));
  log("sent ping");
};
</script></main></html>`;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path === "/") return html(landingPage());
      if (path === "/remote") return html(remotePage());
      if (path.startsWith("/share/")) return sharePage(path.slice("/share/".length), env);

      if (path === "/shares/capabilities" && request.method === "GET") {
        const auth = await requireShareAuth(request, env);
        return auth instanceof Response ? auth : success(request, capabilities());
      }
      if (path === "/shares/preparations" && request.method === "POST") {
        return createPreparation(request, env);
      }
      if (path.startsWith("/shares/preparations/")) {
        const rest = path.slice("/shares/preparations/".length);
        const [id, action] = rest.split("/");
        if (id && action === "confirm" && request.method === "POST") {
          return confirmPreparation(request, env, id);
        }
        if (id && action === "artifacts" && request.method === "POST") {
          const auth = await requireShareAuth(request, env);
          return auth instanceof Response
            ? auth
            : apiError(request, 400, 3208, "artifacts are not supported");
        }
      }
      if (path === "/shares/mine" && request.method === "GET") {
        return listMine(request, env);
      }
      if (path.startsWith("/shares/mine/")) {
        const rest = path.slice("/shares/mine/".length);
        const [id, action] = rest.split("/");
        if (id && !action && request.method === "PATCH") {
          return updateManaged(request, env, id);
        }
        if (id && action === "revoke" && request.method === "POST") {
          return setManagedStatus(request, env, id, "revoked");
        }
        if (id && action === "restore" && request.method === "POST") {
          return setManagedStatus(request, env, id, "active");
        }
        if (id && !action && request.method === "DELETE") {
          return deleteManaged(request, env, id);
        }
      }
      if (path.startsWith("/shares/") && request.method === "GET") {
        const rest = path.slice("/shares/".length);
        const [code, action] = rest.split("/");
        if (code && action === "preview") return previewShare(request, env, code);
        if (code && action === "continuation") return continuationShare(request, env, code);
      }

      if (path === "/api/v1/devices/register" && request.method === "POST") {
        return registerShareDevice(request, env);
      }
      if (path === "/api/v1/devices" && request.method === "GET") {
        return listShareDevices(request, env);
      }
      if (path === "/api/v1/devices/revoke" && request.method === "POST") {
        return revokeShareDevice(request, env);
      }

      if (path === "/api/v1/remote/device" && request.method === "POST") {
        return registerDevice(request, env);
      }
      if (path === "/api/v1/remote/device" && request.method === "GET") {
        return listDevices(request, env);
      }
      if (path === "/api/v1/remote/token" && request.method === "POST") {
        return issueToken(request, env);
      }
      if (path === "/api/v1/remote/ws2") {
        return relayWebSocket(request, env);
      }

      return apiError(request, 404, 3211, "not found");
    } catch (error) {
      return apiError(
        request,
        500,
        3001,
        error instanceof Error ? error.message : "internal error",
      );
    }
  },
};
