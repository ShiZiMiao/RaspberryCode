// 分享页服务端渲染：把 v4 conversation rows 转成可读 HTML。
// 只做文本分享：不加载外部资源、不内联脚本以外的依赖；所有用户内容先 escape 再做受限 markdown 增强。
// 行结构以 packages/shared/src/raspberrycode-protocol-v4/rows.ts 为准，这里按 kind 逐类降级渲染，
// 读不懂的行直接跳过，不能让一条脏数据毁掉整页。
import { PAGE_STYLES } from "./sharePageStyles";

export interface SharePageInput {
  code: string;
  title: string;
  accessMode: string;
  createdAt: number;
  expiresAt: number;
  rows: unknown[];
}

type Row = Record<string, unknown>;

const ACCESS_MODE_LABELS: Record<string, string> = {
  private: "仅自己可见",
  public_readonly: "公开只读",
  public_importable: "公开可导入",
};

const TURN_STATE_LABELS: Record<string, string> = {
  running: "进行中",
  completedSuccess: "已完成",
  completedInterrupted: "已中断",
  failed: "失败",
};

const TOOL_STATUS_LABELS: Record<string, string> = {
  inputStreaming: "准备中",
  pendingApproval: "等待确认",
  running: "运行中",
  success: "完成",
  error: "失败",
  cancelled: "已取消",
};

const TOOL_STATUS_TONES: Record<string, string> = {
  inputStreaming: "muted",
  pendingApproval: "warn",
  running: "warn",
  success: "ok",
  error: "err",
  cancelled: "muted",
};

const USER_ORIGIN_LABELS: Record<string, string> = {
  realUser: "你",
  backgroundResult: "后台任务结果",
  goalContinuation: "目标续跑",
  mailbox: "消息",
  synthetic: "系统",
  workflowLaunch: "工作流",
};

const SUBAGENT_STATUS_LABELS: Record<string, string> = {
  running: "运行中",
  success: "完成",
  failed: "失败",
  cancelled: "已取消",
};

const HOOK_STATE_LABELS: Record<string, string> = {
  running: "运行中",
  completed: "完成",
  failed: "失败",
};

const HOOK_OUTCOME_LABELS: Record<string, string> = {
  success: "成功",
  blocked: "已阻止",
  failed: "失败",
  cancelled: "已取消",
  timed_out: "超时",
};

const ARTIFACT_TYPE_LABELS: Record<string, string> = {
  pdf: "PDF",
  pptx: "PPT",
  docx: "Word",
  xlsx: "Excel",
  image: "图片",
  html: "HTML",
  md: "Markdown",
  text: "文本",
};

const ARTIFACT_TYPE_SHORT_LABELS: Record<string, string> = {
  pdf: "PDF",
  pptx: "PPT",
  docx: "DOC",
  xlsx: "XLS",
  image: "IMG",
  html: "HTML",
  md: "MD",
  text: "TXT",
};

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function record(value: unknown): Row | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : null;
}

function truncate(value: string, limit: number): string {
  if (value.length <= limit) return value;
  return `${value.slice(0, limit)}\n…（已截断，共 ${value.length} 字符）`;
}

function formatDuration(ms: number | null): string {
  if (ms === null || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return `${minutes}m${rest > 0 ? ` ${rest}s` : ""}`;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(
    date.getUTCHours(),
  )}:${pad(date.getUTCMinutes())} UTC`;
}

/** 服务端只能给出 UTC；页面脚本会按访问者时区改写显示文本。 */
function timeTag(ms: number): string {
  return `<time data-local-time datetime="${new Date(ms).toISOString()}">${escapeHtml(
    formatTime(ms),
  )}</time>`;
}

// ---------- 受限 markdown ----------

function renderInline(raw: string): string {
  const slots: string[] = [];
  // 私有区字符做占位符：既不会出现在正常文本里，也不是控制字符。
  const hold = (html: string): string => {
    slots.push(html);
    return `\uE000${slots.length - 1}\uE001`;
  };
  let text = escapeHtml(raw);
  // 行内代码先占位，避免其中的 ** 或链接被继续解析。
  text = text.replace(/`([^`\n]+)`/gu, (_match, code: string) => hold(`<code>${code}</code>`));
  // 显式链接只允许 http/https，避免 javascript: 等协议。
  text = text.replace(
    /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/gu,
    (_match, label: string, url: string) =>
      hold(`<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`),
  );
  text = text.replace(
    /(^|[\s(])(https?:\/\/[^\s<)]+)/gu,
    (_match, prefix: string, url: string) =>
      `${prefix}${hold(`<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`)}`,
  );
  text = text.replace(/\*\*([^*\n]+)\*\*/gu, "<strong>$1</strong>");
  text = text.replace(/\uE000(\d+)\uE001/gu, (_match, index: string) => slots[Number(index)] ?? "");
  return text;
}

function renderMarkdownBlocks(raw: string): string {
  const lines = raw.split(/\r?\n/u);
  const html: string[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let quote: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    html.push(`<p>${paragraph.map(renderInline).join("<br>")}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    const tag = list.ordered ? "ol" : "ul";
    html.push(
      `<${tag}>${list.items.map((item) => `<li>${renderInline(item)}</li>`).join("")}</${tag}>`,
    );
    list = null;
  };
  const flushQuote = () => {
    if (quote.length === 0) return;
    html.push(`<blockquote>${quote.map(renderInline).join("<br>")}</blockquote>`);
    quote = [];
  };
  const flushAll = () => {
    flushParagraph();
    flushList();
    flushQuote();
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushAll();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/u.exec(trimmed);
    if (heading) {
      flushAll();
      // 页面标题已是 h1，正文标题整体下沉两级，保持层级单调。
      const level = Math.min(heading[1]!.length + 2, 6);
      html.push(`<h${level}>${renderInline(heading[2]!)}</h${level}>`);
      continue;
    }
    const quoteMatch = /^>\s?(.*)$/u.exec(trimmed);
    if (quoteMatch) {
      flushParagraph();
      flushList();
      quote.push(quoteMatch[1]!);
      continue;
    }
    const bullet = /^[-*+]\s+(.*)$/u.exec(trimmed);
    if (bullet) {
      flushParagraph();
      flushQuote();
      if (!list || list.ordered) {
        flushList();
        list = { ordered: false, items: [] };
      }
      list.items.push(bullet[1]!);
      continue;
    }
    const ordered = /^\d+[.)]\s+(.*)$/u.exec(trimmed);
    if (ordered) {
      flushParagraph();
      flushQuote();
      if (!list || !list.ordered) {
        flushList();
        list = { ordered: true, items: [] };
      }
      list.items.push(ordered[1]!);
      continue;
    }
    flushList();
    flushQuote();
    paragraph.push(trimmed);
  }
  flushAll();
  return html.join("");
}

function renderMarkdown(raw: string): string {
  const blocks: string[] = [];
  const fence = /```([^\n`]*)\n([\s\S]*?)```/gu;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(raw)) !== null) {
    blocks.push(renderMarkdownBlocks(raw.slice(lastIndex, match.index)));
    const language = match[1]!.trim();
    const code = match[2]!.replace(/\n$/u, "");
    blocks.push(
      `<pre class="code-block"${
        language ? ` data-language="${escapeHtml(language)}"` : ""
      }><code>${escapeHtml(code)}</code></pre>`,
    );
    lastIndex = match.index + match[0].length;
  }
  blocks.push(renderMarkdownBlocks(raw.slice(lastIndex)));
  return blocks.join("");
}

// ---------- 行渲染 ----------

function badge(label: string, tone = "muted"): string {
  return `<span class="badge badge-${tone}">${escapeHtml(label)}</span>`;
}

function renderTurnHeader(row: Row, turnIndex: number): string {
  const state = str(row.state);
  const stateLabel = TURN_STATE_LABELS[state] ?? state;
  const tone =
    state === "completedSuccess"
      ? "ok"
      : state === "failed"
        ? "err"
        : state === "running"
          ? "warn"
          : "muted";
  const parts = [`第 ${turnIndex} 轮`];
  const duration = formatDuration(num(row.activeMs));
  if (duration) parts.push(duration);
  const fileChanges = record(row.fileChanges);
  if (fileChanges) {
    const additions = num(fileChanges.additions) ?? 0;
    const deletions = num(fileChanges.deletions) ?? 0;
    const files = num(fileChanges.files) ?? 0;
    if (files > 0) {
      parts.push(`+${additions} −${deletions} · ${files} 个文件`);
    }
  }
  return `<div class="turn-divider"><span class="turn-label">${escapeHtml(
    parts.join(" · "),
  )}</span>${badge(stateLabel, tone)}</div>`;
}

function renderUserInput(row: Row): string {
  const text = str(row.text);
  if (!text.trim()) return "";
  const origin = str(row.origin);
  const roleLabel = USER_ORIGIN_LABELS[origin] ?? "你";
  const attachments = Array.isArray(row.attachments) ? row.attachments.length : 0;
  const attachmentNote =
    attachments > 0
      ? `<div class="attachment-note">附件 × ${attachments}（分享不含附件）</div>`
      : "";
  return `<section class="msg msg-user">
  <div class="role">${escapeHtml(roleLabel)}</div>
  <div class="bubble md">${renderMarkdown(text)}</div>
  ${attachmentNote}
</section>`;
}

function renderAssistantText(row: Row): string {
  const text = str(row.text);
  if (!text.trim()) return "";
  const state = str(row.state);
  const stateNote =
    state === "interrupted"
      ? `<div class="state-note">该回复被中断</div>`
      : state === "failed"
        ? `<div class="state-note state-note-err">该回复生成失败</div>`
        : "";
  return `<section class="msg msg-assistant">
  <div class="role">RaspberryCode</div>
  <div class="md">${renderMarkdown(text)}</div>
  ${stateNote}
</section>`;
}

function renderReasoning(row: Row): string {
  const text = str(row.text);
  if (!text.trim()) return "";
  const duration = formatDuration(num(row.durationMs));
  return `<details class="card card-reasoning">
  <summary>${badge("思考")}<span class="summary-text">思考过程${
    duration ? ` · ${escapeHtml(duration)}` : ""
  }</span></summary>
  <div class="card-body md">${renderMarkdown(text)}</div>
</details>`;
}

function summarizeToolInput(row: Row): string {
  const input = record(row.input);
  if (input) {
    for (const key of [
      "command",
      "file_path",
      "path",
      "pattern",
      "query",
      "url",
      "description",
      "prompt",
    ]) {
      const value = input[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
  }
  return str(row.inputText).trim();
}

function renderToolCall(row: Row): string {
  const toolName = str(row.toolName) || "工具";
  const status = str(row.status);
  const statusLabel = TOOL_STATUS_LABELS[status] ?? status;
  const tone = TOOL_STATUS_TONES[status] ?? "muted";
  const summary = summarizeToolInput(row).split(/\r?\n/u)[0] ?? "";
  const summaryLine = summary.length > 160 ? `${summary.slice(0, 160)}…` : summary;
  const inputText = str(row.inputText).trim();
  const output = record(row.output);
  const outputText = output ? str(output.text).trim() : "";
  const error = record(row.error);
  const errorMessage = error ? str(error.message) : "";
  const sections: string[] = [];
  if (inputText) {
    sections.push(
      `<div class="card-label">输入</div><pre class="code-block"><code>${escapeHtml(
        truncate(inputText, 8000),
      )}</code></pre>`,
    );
  }
  if (outputText) {
    sections.push(
      `<div class="card-label">输出</div><pre class="code-block"><code>${escapeHtml(
        truncate(outputText, 12000),
      )}</code></pre>`,
    );
  }
  if (errorMessage) {
    sections.push(
      `<div class="card-label">错误</div><pre class="code-block code-error"><code>${escapeHtml(
        truncate(errorMessage, 4000),
      )}</code></pre>`,
    );
  }
  const body = sections.length > 0 ? `<div class="card-body">${sections.join("")}</div>` : "";
  return `<details class="card card-tool">
  <summary>${badge(statusLabel, tone)}<span class="tool-name">${escapeHtml(
    toolName,
  )}</span><span class="tool-summary">${escapeHtml(summaryLine)}</span></summary>
  ${body}
</details>`;
}

function renderArtifact(row: Row): string {
  const name = str(row.displayName) || "产物";
  const artifactType = str(row.artifactType);
  const type = ARTIFACT_TYPE_LABELS[artifactType] ?? artifactType;
  const shortType = ARTIFACT_TYPE_SHORT_LABELS[artifactType] ?? "文件";
  const size = formatBytes(num(row.sizeBytes));
  const meta = [type, size].filter(Boolean).join(" · ");
  return `<div class="card card-artifact">
  <div class="artifact-icon">${escapeHtml(shortType)}</div>
  <div class="artifact-info"><div class="artifact-name">${escapeHtml(
    name,
  )}</div><div class="artifact-meta">${escapeHtml(meta)}</div></div>
</div>`;
}

function renderSubagent(row: Row): string {
  const type = str(row.subagentType) || "子智能体";
  const status = str(row.status);
  const statusLabel = SUBAGENT_STATUS_LABELS[status] ?? status;
  const tone = status === "success" ? "ok" : status === "failed" ? "err" : "warn";
  const summary = str(row.summaryText).trim();
  return `<div class="card card-subagent">
  <div class="card-head">${badge("子智能体", "muted")}<span class="tool-name">${escapeHtml(
    type,
  )}</span>${badge(statusLabel, tone)}</div>
  ${summary ? `<div class="card-body md">${renderMarkdown(truncate(summary, 4000))}</div>` : ""}
</div>`;
}

function renderHookInvocation(row: Row): string {
  const eventName = str(row.hookEventName) || "Hook";
  const state = str(row.state);
  const stateLabel = HOOK_STATE_LABELS[state] ?? state;
  const tone = state === "completed" ? "ok" : state === "failed" ? "err" : "warn";
  const executions = Array.isArray(row.executions) ? row.executions : [];
  const items = executions
    .map((entry) => {
      const execution = record(entry);
      if (!execution) return "";
      const name = str(execution.displayName) || "Hook";
      const outcome = str(execution.outcome);
      const outcomeLabel = HOOK_OUTCOME_LABELS[outcome] ?? outcome;
      const duration = formatDuration(num(execution.durationMs));
      const meta = [outcomeLabel, duration].filter(Boolean).join(" · ");
      return `<li><span class="hook-name">${escapeHtml(name)}</span>${
        meta ? `<span class="hook-meta">${escapeHtml(meta)}</span>` : ""
      }</li>`;
    })
    .filter(Boolean)
    .join("");
  return `<details class="card card-hook">
  <summary>${badge("Hook", "muted")}<span class="tool-name">${escapeHtml(
    eventName,
  )}</span>${badge(stateLabel, tone)}</summary>
  ${items ? `<div class="card-body"><ul class="hook-list">${items}</ul></div>` : ""}
</details>`;
}

function renderTimelineMarker(row: Row): string {
  const marker = record(row.marker);
  if (!marker) return "";
  const type = str(marker.type);
  let label = "";
  switch (type) {
    case "compact": {
      const origin = str(marker.origin) === "auto" ? "自动" : "手动";
      const status = str(marker.status);
      const statusLabel =
        status === "success"
          ? "成功"
          : status === "failed"
            ? "失败"
            : status === "cancelled"
              ? "已取消"
              : "进行中";
      label = `上下文压缩（${origin}）· ${statusLabel}`;
      break;
    }
    case "forkNotice":
      label = "从父会话分叉";
      break;
    case "forkCreated":
      label = "已创建分叉会话";
      break;
    case "modelChange": {
      const from = str(marker.fromModel);
      const to = str(marker.toModel);
      label = from ? `模型切换：${from} → ${to}` : `模型：${to}`;
      break;
    }
    case "worktreeCreated":
      label = `工作树已创建：${str(marker.path)}`;
      break;
    case "goalSet":
      label = `目标：${str(marker.objective)}`;
      break;
    case "goalVerify": {
      const outcome = str(marker.outcome);
      const outcomeLabel =
        outcome === "pass"
          ? "通过"
          : outcome === "notSatisfied"
            ? "未满足"
            : outcome === "failed"
              ? "失败"
              : "进行中";
      label = `目标校验 #${num(marker.iteration) ?? 0} · ${outcomeLabel}`;
      break;
    }
    case "retryNotice":
      label = `重试 #${num(marker.attempt) ?? 0}（${str(marker.reasonCode)}）`;
      break;
    case "checkpointRestored":
      label = "已恢复检查点";
      break;
    default:
      return "";
  }
  return `<div class="timeline-marker"><span>${escapeHtml(label)}</span></div>`;
}

function renderRow(row: unknown, turnIndex: number): string {
  const value = record(row);
  if (!value) return "";
  switch (str(value.kind)) {
    case "turnHeader":
      return renderTurnHeader(value, turnIndex);
    case "userInput":
      return renderUserInput(value);
    case "assistantText":
      return renderAssistantText(value);
    case "reasoning":
      return renderReasoning(value);
    case "toolCall":
      return renderToolCall(value);
    case "artifact":
      return renderArtifact(value);
    case "subagent":
      return renderSubagent(value);
    case "hookInvocation":
      return renderHookInvocation(value);
    case "timelineMarker":
      return renderTimelineMarker(value);
    default:
      return "";
  }
}

// ---------- 页面 ----------

export function renderSharePage(input: SharePageInput): string {
  const rows = Array.isArray(input.rows) ? input.rows : [];
  const rendered: string[] = [];
  let turnIndex = 0;
  for (const row of rows) {
    const value = record(row);
    if (value && str(value.kind) === "turnHeader") {
      turnIndex += 1;
    }
    const html = renderRow(row, Math.max(turnIndex, 1));
    if (html) rendered.push(html);
  }
  const body =
    rendered.length > 0
      ? rendered.join("\n")
      : `<div class="empty">这次分享没有可展示的对话内容。</div>`;
  const accessLabel = ACCESS_MODE_LABELS[input.accessMode] ?? input.accessMode;
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${escapeHtml(input.title)}</title>
<style>${PAGE_STYLES}</style>
</head>
<body>
<main class="page">
  <header class="page-header">
    <h1>${escapeHtml(input.title)}</h1>
    <div class="meta">
      <span>${escapeHtml(accessLabel)}</span>
      <span class="dot">·</span>
      <span>创建于 ${timeTag(input.createdAt)}</span>
      <span class="dot">·</span>
      <span>有效期至 ${timeTag(input.expiresAt)}</span>
      <button class="copy-button" id="copy-link" type="button">复制链接</button>
    </div>
  </header>
  <article class="conversation">
${body}
  </article>
  <footer class="page-footer">
    <span>RaspberryCode 分享</span>
    <span>code: <code>${escapeHtml(input.code)}</code></span>
    <span>仅包含文本内容</span>
  </footer>
</main>
<script>
document.querySelectorAll("time[data-local-time]").forEach(function (node) {
  var date = new Date(node.getAttribute("datetime"));
  if (!isNaN(date.getTime())) {
    node.textContent = date.toLocaleString();
  }
});
document.getElementById("copy-link").addEventListener("click", async function () {
  var button = this;
  try {
    await navigator.clipboard.writeText(location.href);
    button.textContent = "已复制";
  } catch (error) {
    button.textContent = "复制失败";
  }
  setTimeout(function () { button.textContent = "复制链接"; }, 1500);
});
</script>
</body>
</html>`;
}
