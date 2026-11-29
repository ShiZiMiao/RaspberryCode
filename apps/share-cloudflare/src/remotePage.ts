// Web 远控页面：由 Worker 直接托管，通过 relay 与桌面被控端通信。
// 终端 token 放在 URL fragment，不进入 HTTP 请求与服务端日志。
// 页面只依赖浏览器原生 WebSocket / fetch，不加载外部资源。

import { renderRemotePageScript } from "./remotePageScript";

export function renderRemotePage(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<title>RaspberryCode 远控</title>
<style>
:root {
  color-scheme: light dark;
  --bg: #ffffff;
  --fg: #1f2328;
  --muted: #656d76;
  --border: #d8dee4;
  --surface: #f6f8fa;
  --accent: #0969da;
  --user-bg: #f0f6ff;
  --user-border: #c8dcf5;
  --code-bg: #f6f8fa;
  --ok: #1a7f37;
  --warn: #9a6700;
  --err: #cf222e;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0d1117;
    --fg: #e6edf3;
    --muted: #8d96a0;
    --border: #30363d;
    --surface: #161b22;
    --accent: #4493f8;
    --user-bg: #121d2f;
    --user-border: #1f3a5f;
    --code-bg: #161b22;
    --ok: #3fb950;
    --warn: #d29922;
    --err: #f85149;
  }
}
* { box-sizing: border-box; }
html, body { height: 100%; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--fg);
  font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC",
    "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  -webkit-font-smoothing: antialiased;
}
.topbar {
  height: 52px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 16px;
  border-bottom: 1px solid var(--border);
}
.brand { font-weight: 600; white-space: nowrap; }
.device { font-size: 12px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.status { margin-left: auto; font-size: 12px; color: var(--muted); white-space: nowrap; }
.status-ok { color: var(--ok); }
.status-warn { color: var(--warn); }
.status-err { color: var(--err); }
.layout { display: flex; height: calc(100% - 52px); min-height: 0; }
.sidebar {
  width: 300px;
  flex: none;
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.sidebar-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  font-size: 12px;
  color: var(--muted);
}
.sidebar-head button {
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--fg);
  border-radius: 6px;
  padding: 2px 10px;
  font-size: 12px;
  cursor: pointer;
}
.session-list { flex: 1; overflow-y: auto; padding: 0 8px 12px; }
.session {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  text-align: left;
  border: 1px solid transparent;
  background: transparent;
  color: inherit;
  border-radius: 8px;
  padding: 8px 10px;
  cursor: pointer;
  font: inherit;
}
.session:hover { background: var(--surface); }
.session.active { background: var(--surface); border-color: var(--border); }
.session-title { font-size: 14px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.session-meta { font-size: 11px; color: var(--muted); }
.conversation { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.conversation-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--border);
  min-height: 44px;
}
.conversation-title { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.back {
  display: none;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--fg);
  border-radius: 6px;
  padding: 2px 10px;
  font-size: 12px;
  cursor: pointer;
}
.messages { flex: 1; overflow-y: auto; padding: 16px; }
.msg { margin-bottom: 14px; }
.msg-user { display: flex; justify-content: flex-end; }
.msg-user .bubble {
  max-width: 85%;
  background: var(--user-bg);
  border: 1px solid var(--user-border);
  border-radius: 12px;
  padding: 8px 12px;
}
.msg-tool {
  display: flex;
  gap: 8px;
  align-items: baseline;
  font-size: 12px;
  color: var(--muted);
  border-left: 2px solid var(--border);
  padding-left: 8px;
  overflow: hidden;
}
.tool-name { font-weight: 600; white-space: nowrap; }
.tool-status { font-size: 11px; white-space: nowrap; }
.tool-summary {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.composer {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 12px 16px;
  padding: 10px 12px 8px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface);
}
.composer textarea {
  width: 100%;
  resize: none;
  border: none;
  outline: none;
  background: transparent;
  color: inherit;
  font: inherit;
  min-height: 24px;
  max-height: 160px;
  padding: 2px 2px 0;
  overflow-y: auto;
}
.composer-toolbar { display: flex; align-items: center; gap: 8px; }
.attach-button {
  width: 32px;
  height: 32px;
  border: none;
  background: transparent;
  color: var(--muted);
  border-radius: 8px;
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}
.attach-button:hover { background: var(--bg); color: var(--fg); }
.send-button {
  margin-left: auto;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 50%;
  background: var(--accent);
  color: #ffffff;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
.send-button:disabled { opacity: 0.5; cursor: default; }
.composer-wrap { border-top: 1px solid var(--border); }
.composer-attachments { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 16px 0; }
.composer-attachment {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 3px 8px;
  background: var(--surface);
  max-width: 100%;
}
.composer-attachment span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.composer-attachment button {
  border: none;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  font-size: 14px;
  padding: 0 2px;
}
.upload-status { font-size: 12px; color: var(--muted); padding: 6px 16px 0; }
.attachments { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.attachment-image {
  max-width: 220px;
  max-height: 220px;
  border-radius: 8px;
  border: 1px solid var(--border);
  display: block;
  background: var(--surface);
}
.attachment-file {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--muted);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 4px 8px;
  background: var(--surface);
  max-width: 100%;
}
.attachment-file span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.permission-card {
  border: 1px solid var(--warn);
  background: color-mix(in srgb, var(--warn) 8%, transparent);
  border-radius: 10px;
  padding: 10px 12px;
  margin-bottom: 12px;
}
.permission-title { font-weight: 600; font-size: 13px; }
.permission-reason { font-size: 12px; color: var(--muted); margin: 4px 0 8px; white-space: pre-wrap; }
.permission-options { display: flex; flex-wrap: wrap; gap: 6px; }
.permission-options button {
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--fg);
  border-radius: 6px;
  padding: 4px 10px;
  font-size: 12px;
  cursor: pointer;
}
.permission-options button.primary { background: var(--accent); border-color: var(--accent); color: #ffffff; }
.permission-options button:disabled { opacity: 0.5; cursor: default; }
.md p { margin: 0 0 8px; }
.md p:last-child { margin-bottom: 0; }
.md ul, .md ol { margin: 0 0 8px; padding-left: 22px; }
.md li { margin: 2px 0; }
.md code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.9em;
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 1px 4px;
}
.md pre.code {
  margin: 0 0 8px;
  padding: 10px 12px;
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow-x: auto;
  font-size: 13px;
}
.md pre.code code { border: none; background: transparent; padding: 0; white-space: pre; }
.md a { color: var(--accent); text-decoration: none; }
.md a:hover { text-decoration: underline; }
.empty { color: var(--muted); text-align: center; padding: 32px 0; font-size: 13px; }
.running { color: var(--muted); font-size: 12px; padding: 4px 0; }
.error-note { color: var(--err); font-size: 12px; padding: 4px 0; white-space: pre-wrap; }
.gate {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg);
  padding: 24px;
}
.gate[hidden] { display: none; }
.gate-card { max-width: 420px; text-align: center; }
.gate-card h1 { font-size: 20px; margin: 0 0 12px; }
.gate-card p { color: var(--muted); font-size: 14px; margin: 0; }
@media (max-width: 720px) {
  .sidebar { width: 100%; border-right: none; }
  .conversation { display: none; }
  .layout.show-conversation .sidebar { display: none; }
  .layout.show-conversation .conversation { display: flex; }
  .back { display: inline-flex; }
  .device { display: none; }
}
</style>
</head>
<body>
<header class="topbar">
  <span class="brand">RaspberryCode 远控</span>
  <span class="device" id="device"></span>
  <span class="status" id="status">连接中…</span>
</header>
<main class="layout" id="layout">
  <aside class="sidebar">
    <div class="sidebar-head">
      <span>任务</span>
      <button type="button" id="refresh">刷新</button>
    </div>
    <div class="session-list" id="sessions">
      <div class="empty">连接后加载任务</div>
    </div>
  </aside>
  <section class="conversation">
    <div class="conversation-head">
      <button type="button" class="back" id="back">返回</button>
      <div class="conversation-title" id="conversation-title">选择一个任务</div>
    </div>
    <div class="messages" id="messages">
      <div class="empty">从左侧选择一个任务开始远控</div>
    </div>
    <div class="composer-wrap">
      <div class="composer-attachments" id="composer-attachments" hidden></div>
      <div class="upload-status" id="upload-status" hidden></div>
      <form class="composer" id="composer">
        <textarea id="input" rows="1" placeholder="输入消息，Enter 发送，Shift+Enter 换行"></textarea>
        <div class="composer-toolbar">
          <button type="button" class="attach-button" id="attach" title="添加图片或文件">＋</button>
          <button type="submit" class="send-button" id="send" title="发送">↑</button>
        </div>
        <input type="file" id="file-input" multiple hidden>
      </form>
    </div>
  </section>
</main>
<div class="gate" id="gate" hidden>
  <div class="gate-card">
    <h1>RaspberryCode 远控</h1>
    <p id="gate-text">请从桌面端「远程控制」复制完整链接后打开。</p>
  </div>
</div>
<script>
  ${renderRemotePageScript()}
</script>
</body>
</html>`;
}
