// Web 远控页脚本（核心）：连接、任务列表、消息渲染与发送入口。
// 附件/权限/上传等交互拆到 remotePageScriptFeatures，避免单文件超过行数上限。
import { renderRemotePageScriptFeatures } from "./remotePageScriptFeatures";

export function renderRemotePageScript(): string {
  return `(function () {
  "use strict";

  var state = {
    token: "",
    sid: "",
    socket: null,
    paired: false,
    kicked: false,
    device: null,
    sessions: [],
    activeTaskId: null,
    running: false,
    sending: false,
    lastSignature: "",
    reconnectAttempt: 0,
    reconnectTimer: null,
    pollTimer: null,
    polling: false,
    pending: new Map(),
    requestSeq: 0,
    selectedFiles: [],
    attachmentCache: new Map(),
    attachmentLoading: new Set(),
    permissionBusy: new Set()
  };

  var els = {
    gate: document.getElementById("gate"),
    gateText: document.getElementById("gate-text"),
    status: document.getElementById("status"),
    device: document.getElementById("device"),
    sessions: document.getElementById("sessions"),
    messages: document.getElementById("messages"),
    title: document.getElementById("conversation-title"),
    composer: document.getElementById("composer"),
    input: document.getElementById("input"),
    send: document.getElementById("send"),
    layout: document.getElementById("layout"),
    back: document.getElementById("back"),
    refresh: document.getElementById("refresh"),
    attach: document.getElementById("attach"),
    fileInput: document.getElementById("file-input"),
    composerAttachments: document.getElementById("composer-attachments"),
    uploadStatus: document.getElementById("upload-status")
  };

  function parseHash() {
    var params = new URLSearchParams(location.hash.replace(/^#/, ""));
    state.token = params.get("token") || "";
    state.sid = params.get("sid") || "";
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function renderInline(raw) {
    var slots = [];
    function hold(html) {
      slots.push(html);
      return "\\uE000" + (slots.length - 1) + "\\uE001";
    }
    var text = escapeHtml(raw);
    text = text.replace(/\`([^\`\\n]+)\`/g, function (_match, code) {
      return hold("<code>" + code + "</code>");
    });
    text = text.replace(/\\[([^\\]\\n]+)\\]\\((https?:\\/\\/[^\\s)]+)\\)/g, function (_match, label, url) {
      return hold('<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + "</a>");
    });
    text = text.replace(/\\*\\*([^*\\n]+)\\*\\*/g, "<strong>$1</strong>");
    text = text.replace(/\\uE000(\\d+)\\uE001/g, function (_match, index) {
      return slots[Number(index)] || "";
    });
    return text;
  }

  function renderBlocks(raw) {
    var lines = raw.split(/\\r?\\n/);
    var html = [];
    var paragraph = [];
    var list = null;
    function flushParagraph() {
      if (!paragraph.length) return;
      html.push("<p>" + paragraph.map(renderInline).join("<br>") + "</p>");
      paragraph = [];
    }
    function flushList() {
      if (!list) return;
      html.push(
        "<" + list.tag + ">" +
          list.items.map(function (item) { return "<li>" + renderInline(item) + "</li>"; }).join("") +
          "</" + list.tag + ">"
      );
      list = null;
    }
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) {
        flushParagraph();
        flushList();
        continue;
      }
      var bullet = /^[-*+]\\s+(.*)$/.exec(line);
      if (bullet) {
        flushParagraph();
        if (!list || list.tag !== "ul") {
          flushList();
          list = { tag: "ul", items: [] };
        }
        list.items.push(bullet[1]);
        continue;
      }
      var ordered = /^\\d+[.)]\\s+(.*)$/.exec(line);
      if (ordered) {
        flushParagraph();
        if (!list || list.tag !== "ol") {
          flushList();
          list = { tag: "ol", items: [] };
        }
        list.items.push(ordered[1]);
        continue;
      }
      flushList();
      paragraph.push(line);
    }
    flushParagraph();
    flushList();
    return html.join("");
  }

  function renderMarkdown(raw) {
    var parts = [];
    var fence = /\`\`\`([^\\n\`]*)\\n([\\s\\S]*?)\`\`\`/g;
    var last = 0;
    var match;
    while ((match = fence.exec(raw))) {
      parts.push(renderBlocks(raw.slice(last, match.index)));
      parts.push('<pre class="code"><code>' + escapeHtml(match[2].replace(/\\n$/, "")) + "</code></pre>");
      last = match.index + match[0].length;
    }
    parts.push(renderBlocks(raw.slice(last)));
    return parts.join("");
  }

  function formatRelative(ms) {
    var diff = Date.now() - ms;
    if (!ms || diff < 0) return "";
    if (diff < 60000) return "刚刚";
    if (diff < 3600000) return Math.floor(diff / 60000) + " 分钟前";
    if (diff < 86400000) return Math.floor(diff / 3600000) + " 小时前";
    return Math.floor(diff / 86400000) + " 天前";
  }

  function setStatus(text, tone) {
    els.status.textContent = text;
    els.status.className = "status" + (tone ? " status-" + tone : "");
  }

  function updateDeviceLabel() {
    if (state.device && state.device.name) {
      els.device.textContent =
        state.device.name + (state.device.platform ? " · " + state.device.platform : "");
    }
  }

  function resolvePending(requestId, value) {
    var entry = state.pending.get(requestId);
    if (!entry) return;
    state.pending.delete(requestId);
    clearTimeout(entry.timer);
    entry.resolve(value);
  }

  function rejectPending(requestId, message) {
    var entry = state.pending.get(requestId);
    if (!entry) return;
    state.pending.delete(requestId);
    clearTimeout(entry.timer);
    entry.reject(new Error(message || "远控请求失败"));
  }

  function rejectAllPending(message) {
    state.pending.forEach(function (entry) {
      clearTimeout(entry.timer);
      entry.reject(new Error(message));
    });
    state.pending.clear();
  }

  function sendRequest(type, payload, timeoutMs) {
    return new Promise(function (resolve, reject) {
      if (!state.socket || state.socket.readyState !== WebSocket.OPEN) {
        reject(new Error("连接未就绪"));
        return;
      }
      var requestId = "r" + ++state.requestSeq;
      var timer = setTimeout(function () {
        state.pending.delete(requestId);
        reject(new Error("请求超时"));
      }, timeoutMs || 15000);
      state.pending.set(requestId, { resolve: resolve, reject: reject, timer: timer });
      var message = { type: type, requestId: requestId };
      if (payload) {
        for (var key in payload) {
          if (Object.prototype.hasOwnProperty.call(payload, key)) message[key] = payload[key];
        }
      }
      // relay 只转发 data 消息；应用层请求必须包在 payload 里。
      state.socket.send(JSON.stringify({ type: "data", payload: message }));
    });
  }

  function handlePayload(payload) {
    if (!payload || typeof payload !== "object") return;
    var type = payload.type;
    if (type === "hello_ack") {
      state.device = payload.device || null;
      updateDeviceLabel();
      resolvePending(payload.requestId, payload);
      return;
    }
    if (type === "pong") {
      resolvePending(payload.requestId, payload);
      return;
    }
    if (type === "error") {
      rejectPending(payload.requestId, payload.message);
      return;
    }
    if (type === "sessions.list.result") {
      renderSessions(payload.sessions || []);
      resolvePending(payload.requestId, payload);
      return;
    }
    if (type === "session.read.result") {
      if (payload.taskId === state.activeTaskId) renderMessages(payload);
      resolvePending(payload.requestId, payload);
      return;
    }
    if (type === "session.prompt.result") {
      resolvePending(payload.requestId, payload);
      return;
    }
    if (type === "attachment.read.chunk") {
      var entry = state.pending.get(payload.requestId);
      if (!entry) return;
      if (!entry.chunks) entry.chunks = [];
      entry.chunks[payload.seq] = payload.dataBase64;
      if (payload.done) {
        resolvePending(payload.requestId, {
          chunks: entry.chunks,
          mediaType: payload.mediaType,
          totalBytes: payload.totalBytes
        });
      }
      return;
    }
    if (
      type === "attachment.upload.begin.result" ||
      type === "attachment.upload.chunk.result" ||
      type === "attachment.upload.commit.result" ||
      type === "attachment.upload.abort.result" ||
      type === "permission.respond.result"
    ) {
      resolvePending(payload.requestId, payload);
    }
  }

  function setPaired(paired) {
    var wasPaired = state.paired;
    state.paired = paired;
    if (paired) {
      setStatus("已连接", "ok");
      if (!wasPaired) {
        sendRequest("hello").catch(function () {});
        loadSessions();
      }
    } else {
      setStatus("等待桌面端上线", "warn");
    }
  }

  function handleRelayMessage(event) {
    var message;
    try {
      message = JSON.parse(event.data);
    } catch (error) {
      return;
    }
    if (message.type === "data") {
      handlePayload(message.payload);
      return;
    }
    if (message.type === "auth_ack") {
      setPaired(message.pair_status === "matched");
      return;
    }
    if (message.type === "pair_status_ack") {
      setPaired(message.pair_status === "matched");
      return;
    }
    if (message.type === "error") {
      if (message.code === "KICKED") {
        state.kicked = true;
        setStatus("连接已被其他终端接管", "err");
        rejectAllPending("连接已被接管");
        if (state.socket) state.socket.close();
        return;
      }
      if (message.code === "DEVICE_OFFLINE") {
        setStatus("桌面端离线", "warn");
        rejectAllPending("桌面端离线");
        return;
      }
      setStatus("relay 错误：" + (message.message || message.code || "未知"), "err");
    }
  }

  var heartbeatTimer = null;

  function startHeartbeat() {
    stopHeartbeat();
    heartbeatTimer = setInterval(function () {
      if (state.socket && state.socket.readyState === WebSocket.OPEN) {
        state.socket.send(JSON.stringify({ type: "pair_status_query" }));
      }
    }, 5000);
  }

  function stopHeartbeat() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function scheduleReconnect() {
    if (state.reconnectTimer || state.kicked) return;
    var delay = Math.min(1000 * Math.pow(2, state.reconnectAttempt), 15000);
    state.reconnectAttempt += 1;
    state.reconnectTimer = setTimeout(function () {
      state.reconnectTimer = null;
      connect();
    }, delay);
  }

  function connect() {
    if (!state.token || !state.sid || state.kicked) return;
    setStatus("连接中…", "warn");
    var url =
      (location.protocol === "https:" ? "wss://" : "ws://") +
      location.host +
      "/api/v1/remote/ws2?token=" +
      encodeURIComponent(state.token) +
      "&mid=web-remote";
    var socket = new WebSocket(url);
    state.socket = socket;
    socket.onopen = function () {
      state.reconnectAttempt = 0;
      socket.send(
        JSON.stringify({
          type: "auth_init",
          device_sid: state.sid,
          meta: { platform: "web" }
        })
      );
      startHeartbeat();
    };
    socket.onmessage = handleRelayMessage;
    socket.onclose = function () {
      stopHeartbeat();
      if (state.socket === socket) state.socket = null;
      rejectAllPending("连接已断开");
      if (state.kicked) return;
      setStatus("连接断开，正在重连…", "warn");
      scheduleReconnect();
    };
    socket.onerror = function () {};
  }

  function loadSessions() {
    sendRequest("sessions.list").catch(function (error) {
      els.sessions.innerHTML =
        '<div class="empty">加载任务失败：' + escapeHtml(error.message) + "</div>";
    });
  }

  function renderSessions(sessions) {
    state.sessions = sessions;
    if (!sessions.length) {
      els.sessions.innerHTML = '<div class="empty">还没有任务</div>';
      return;
    }
    var html = "";
    for (var i = 0; i < sessions.length; i++) {
      var session = sessions[i];
      var active = session.taskId === state.activeTaskId ? " active" : "";
      html +=
        '<button type="button" class="session' + active + '" data-task-id="' +
        escapeHtml(session.taskId) + '">' +
        '<span class="session-title">' + escapeHtml(session.title || "未命名任务") + "</span>" +
        '<span class="session-meta">' + escapeHtml(formatRelative(session.updatedAt)) +
        (session.status ? " · " + escapeHtml(session.status) : "") +
        "</span></button>";
    }
    els.sessions.innerHTML = html;
  }

  function openSession(taskId) {
    state.activeTaskId = taskId;
    state.running = false;
    state.lastSignature = "";
    clearAttachmentCache();
    clearSelectedFiles();
    setUploadStatus("");
    els.layout.classList.add("show-conversation");
    els.messages.innerHTML = '<div class="empty">加载中…</div>';
    els.title.textContent = "加载中…";
    renderSessions(state.sessions);
    // 首次打开任务可能触发桌面端冷启动 runtime，15s 不够；给足 60s 再报超时。
    sendRequest("session.read", { taskId: taskId }, 60000).catch(function (error) {
      els.messages.innerHTML =
        '<div class="empty">加载失败：' + escapeHtml(error.message) + "</div>";
    });
  }
` + renderRemotePageScriptFeatures();
}
