// 分享页样式：服务端内联到 <style>，不依赖外部资源。
// 深浅色跟随系统；窄屏隐藏工具摘要，代码块内部横向滚动而不是撑破页面。
export const PAGE_STYLES = `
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
body {
  margin: 0;
  background: var(--bg);
  color: var(--fg);
  font: 15px/1.7 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC",
    "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  -webkit-font-smoothing: antialiased;
}
.page { max-width: 860px; margin: 0 auto; padding: 40px 20px 72px; }
header.page-header { border-bottom: 1px solid var(--border); padding-bottom: 20px; margin-bottom: 28px; }
h1 { font-size: 26px; line-height: 1.35; margin: 0 0 12px; word-break: break-word; }
.meta { display: flex; flex-wrap: wrap; gap: 8px 16px; color: var(--muted); font-size: 13px; align-items: center; }
.meta .dot { opacity: 0.5; }
.copy-button {
  margin-left: auto;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--fg);
  border-radius: 6px;
  padding: 4px 12px;
  font-size: 13px;
  cursor: pointer;
}
.copy-button:hover { border-color: var(--accent); color: var(--accent); }
.msg { margin: 0 0 22px; }
.msg .role { font-size: 12px; font-weight: 600; color: var(--muted); margin-bottom: 6px; letter-spacing: 0.02em; }
.msg-user .bubble {
  background: var(--user-bg);
  border: 1px solid var(--user-border);
  border-radius: 10px;
  padding: 12px 16px;
}
.msg-assistant .md { padding: 0 2px; }
.attachment-note { margin-top: 6px; font-size: 12px; color: var(--muted); }
.state-note { margin-top: 6px; font-size: 12px; color: var(--warn); }
.state-note-err { color: var(--err); }
.md p { margin: 0 0 10px; }
.md p:last-child { margin-bottom: 0; }
.md h3, .md h4, .md h5, .md h6 { margin: 18px 0 8px; line-height: 1.4; }
.md ul, .md ol { margin: 0 0 10px; padding-left: 24px; }
.md li { margin: 2px 0; }
.md blockquote {
  margin: 0 0 10px;
  padding: 4px 14px;
  border-left: 3px solid var(--border);
  color: var(--muted);
}
.md code {
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 0.9em;
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 1px 5px;
}
.md a { color: var(--accent); text-decoration: none; }
.md a:hover { text-decoration: underline; }
.code-block {
  margin: 0 0 10px;
  padding: 12px 14px;
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow-x: auto;
  font-size: 13px;
  line-height: 1.55;
}
.code-block code {
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  white-space: pre;
}
.code-error { border-color: var(--err); }
.turn-divider {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 30px 0 18px;
  color: var(--muted);
  font-size: 12px;
}
.turn-divider::before, .turn-divider::after { content: ""; flex: 1; border-top: 1px solid var(--border); }
.turn-label { white-space: nowrap; }
.badge {
  display: inline-block;
  border-radius: 999px;
  padding: 0 8px;
  font-size: 11px;
  line-height: 18px;
  border: 1px solid var(--border);
  color: var(--muted);
  background: var(--surface);
  white-space: nowrap;
}
.badge-ok { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 40%, transparent); }
.badge-warn { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 40%, transparent); }
.badge-err { color: var(--err); border-color: color-mix(in srgb, var(--err) 40%, transparent); }
.card {
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  margin: 0 0 14px;
  overflow: hidden;
}
.card > summary {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 14px;
  cursor: pointer;
  list-style: none;
  font-size: 13px;
  min-width: 0;
}
.card > summary::-webkit-details-marker { display: none; }
.card > summary::before {
  content: "▸";
  color: var(--muted);
  font-size: 11px;
  transition: transform 0.15s ease;
}
.card[open] > summary::before { transform: rotate(90deg); }
.summary-text { color: var(--muted); }
.tool-name { font-weight: 600; white-space: nowrap; }
.tool-summary {
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 12px;
}
.card-body { padding: 4px 14px 12px; border-top: 1px solid var(--border); }
.card-label { font-size: 11px; font-weight: 600; color: var(--muted); margin: 10px 0 6px; }
.card-body .code-block { margin-bottom: 0; }
.card-head { display: flex; align-items: center; gap: 8px; padding: 9px 14px; font-size: 13px; }
.card-artifact { display: flex; align-items: center; gap: 12px; padding: 12px 14px; }
.artifact-icon {
  width: 40px;
  height: 40px;
  border-radius: 8px;
  background: var(--bg);
  border: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 600;
  color: var(--muted);
  flex: none;
}
.artifact-name { font-weight: 600; word-break: break-all; }
.artifact-meta { font-size: 12px; color: var(--muted); }
.hook-list { margin: 8px 0 0; padding-left: 18px; font-size: 13px; }
.hook-list li { margin: 4px 0; }
.hook-meta { color: var(--muted); margin-left: 8px; font-size: 12px; }
.timeline-marker {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 16px 0;
  color: var(--muted);
  font-size: 12px;
}
.timeline-marker::before, .timeline-marker::after { content: ""; flex: 1; border-top: 1px dashed var(--border); }
.timeline-marker span { white-space: nowrap; }
footer.page-footer {
  margin-top: 40px;
  padding-top: 16px;
  border-top: 1px solid var(--border);
  color: var(--muted);
  font-size: 12px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
}
footer.page-footer code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.empty { color: var(--muted); padding: 32px 0; text-align: center; }
@media (max-width: 640px) {
  .page { padding: 24px 14px 56px; }
  h1 { font-size: 21px; }
  .copy-button { margin-left: 0; }
  .tool-summary { display: none; }
}
@media print {
  .copy-button { display: none; }
  .card { break-inside: avoid; }
}
`;
