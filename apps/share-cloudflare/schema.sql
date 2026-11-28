CREATE TABLE IF NOT EXISTS share_records (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  access_mode TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  source_session_id TEXT,
  schema_version INTEGER NOT NULL,
  rows_json TEXT NOT NULL,
  content_blocks_json TEXT,
  integrity_json TEXT NOT NULL,
  selected_product_turn_ids_json TEXT NOT NULL,
  client_request_id TEXT,
  payload_sha256 TEXT NOT NULL,
  artifact_count INTEGER NOT NULL DEFAULT 0,
  owner_device_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_share_records_created_at
  ON share_records (created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS share_preparations (
  id TEXT PRIMARY KEY,
  client_request_id TEXT NOT NULL,
  title TEXT NOT NULL,
  access_mode TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  source_session_id TEXT,
  payload_sha256 TEXT NOT NULL,
  artifact_count INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  confirmed_share_id TEXT,
  owner_device_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_share_preparations_client_request
  ON share_preparations (client_request_id);

CREATE TABLE IF NOT EXISTS share_devices (
  device_id TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,
  name TEXT,
  created_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  daily_share_count INTEGER NOT NULL DEFAULT 0,
  daily_reset_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  device_sid TEXT PRIMARY KEY,
  device_mid TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER
);
