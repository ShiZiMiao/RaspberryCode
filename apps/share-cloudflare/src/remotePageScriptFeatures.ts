// Web 远控页脚本（附件与交互）：图片/附件展示、上传、权限审批。
// 与核心脚本拼接为同一个 IIFE，函数声明在拼接后共享同一作用域。
export function renderRemotePageScriptFeatures(): string {
  return `  function clearAttachmentCache() {
    state.attachmentCache.forEach(function (entry) {
      if (entry && entry.url) URL.revokeObjectURL(entry.url);
    });
    state.attachmentCache.clear();
    state.attachmentLoading.clear();
  }

  function formatBytes(bytes) {
    if (!bytes || bytes < 1024) return (bytes || 0) + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  }

  function attachmentSignature(messages) {
    var parts = [];
    for (var i = 0; i < messages.length; i++) {
      var list = messages[i].attachments || [];
      for (var j = 0; j < list.length; j++) parts.push(list[j].ref);
    }
    return parts.join(",");
  }

  function findPendingAttachmentNodes(ref) {
    var all = document.querySelectorAll("[data-attachment-pending]");
    var result = [];
    for (var i = 0; i < all.length; i++) {
      if (all[i].getAttribute("data-attachment-pending") === ref) result.push(all[i]);
    }
    return result;
  }

  function loadAttachment(attachment) {
    if (state.attachmentLoading.has(attachment.ref)) return;
    state.attachmentLoading.add(attachment.ref);
    var payload = {
      taskId: state.activeTaskId,
      ref: attachment.ref,
      mime: attachment.mime
    };
    if (typeof attachment.rowId === "number") payload.rowId = attachment.rowId;
    if (attachment.entityId) payload.entityId = attachment.entityId;
    if (typeof attachment.index === "number") payload.attachmentIndex = attachment.index;
    sendRequest("attachment.read", payload, 60000)
      .then(function (result) {
        var binary = atob((result.chunks || []).join(""));
        var bytes = new Uint8Array(binary.length);
        for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        var blob = new Blob([bytes], { type: result.mediaType || attachment.mime });
        var url = URL.createObjectURL(blob);
        state.attachmentCache.set(attachment.ref, { url: url });
        var nodes = findPendingAttachmentNodes(attachment.ref);
        for (var j = 0; j < nodes.length; j++) {
          var img = document.createElement("img");
          img.className = "attachment-image";
          img.alt = attachment.fileName;
          img.src = url;
          nodes[j].parentNode.replaceChild(img, nodes[j]);
        }
      })
      .catch(function (error) {
        state.attachmentCache.set(attachment.ref, { error: error.message });
        var nodes = findPendingAttachmentNodes(attachment.ref);
        for (var j = 0; j < nodes.length; j++) {
          nodes[j].textContent = "图片加载失败：" + attachment.fileName;
        }
      })
      .finally(function () {
        state.attachmentLoading.delete(attachment.ref);
      });
  }

  function renderAttachments(message) {
    var list = message.attachments || [];
    if (!list.length) return "";
    var html = '<div class="attachments">';
    for (var i = 0; i < list.length; i++) {
      var attachment = list[i];
      var mime = String(attachment.mime || "");
      if (mime.indexOf("image/") === 0) {
        var cached = state.attachmentCache.get(attachment.ref);
        if (cached && cached.url) {
          html +=
            '<img class="attachment-image" alt="' +
            escapeHtml(attachment.fileName) +
            '" src="' +
            cached.url +
            '">';
        } else {
          html +=
            '<span class="attachment-file" data-attachment-pending="' +
            escapeHtml(attachment.ref) +
            '">图片 ' +
            escapeHtml(attachment.fileName) +
            " · " +
            formatBytes(attachment.bytes) +
            "</span>";
          loadAttachment(attachment);
        }
      } else {
        html +=
          '<span class="attachment-file">文件 ' +
          escapeHtml(attachment.fileName) +
          " · " +
          formatBytes(attachment.bytes) +
          "</span>";
      }
    }
    return html + "</div>";
  }

  function renderPermissionCard(permission) {
    var busy = state.permissionBusy.has(permission.requestId);
    var html =
      '<div class="permission-card" data-permission-id="' +
      escapeHtml(permission.requestId) +
      '"><div class="permission-title">工具请求权限：' +
      escapeHtml(permission.toolName || "未知工具") +
      "</div>";
    if (permission.reason) {
      html += '<div class="permission-reason">' + escapeHtml(permission.reason) + "</div>";
    }
    html += '<div class="permission-options">';
    var options = permission.options || [];
    for (var i = 0; i < options.length; i++) {
      var option = options[i];
      var primary =
        option.kind === "allow" || option.kind === "allow_once" || option.kind === "allow_always"
          ? "primary"
          : "";
      html +=
        '<button type="button" class="' +
        primary +
        '" data-permission-option="' +
        escapeHtml(option.optionId) +
        '"' +
        (busy ? " disabled" : "") +
        ">" +
        escapeHtml(option.name) +
        "</button>";
    }
    return html + "</div></div>";
  }

  function renderMessages(snapshot) {
    state.running = Boolean(snapshot.running);
    els.title.textContent = snapshot.title || "任务";
    var messages = snapshot.messages || [];
    var permissions = snapshot.pendingPermissions || [];
    var last = messages.length ? messages[messages.length - 1] : null;
    var signature =
      messages.length +
      ":" +
      (last ? last.role + ":" + last.text.length + ":" + (last.toolStatus || "") : "") +
      ":" +
      (state.running ? "1" : "0") +
      ":" +
      (snapshot.error || "") +
      ":" +
      attachmentSignature(messages) +
      ":" +
      JSON.stringify(permissions);
    if (signature === state.lastSignature) return;
    state.lastSignature = signature;
    if (!messages.length && !permissions.length) {
      els.messages.innerHTML = '<div class="empty">这个任务还没有消息</div>';
      return;
    }
    var nearBottom =
      els.messages.scrollHeight - els.messages.scrollTop - els.messages.clientHeight < 80;
    var html = "";
    for (var i = 0; i < messages.length; i++) {
      var message = messages[i];
      if (message.role === "user") {
        html +=
          '<div class="msg msg-user"><div class="bubble md">' +
          renderMarkdown(message.text) +
          renderAttachments(message) +
          "</div></div>";
      } else if (message.role === "assistant") {
        html +=
          '<div class="msg msg-assistant"><div class="md">' +
          renderMarkdown(message.text) +
          "</div></div>";
      } else {
        html +=
          '<div class="msg msg-tool"><span class="tool-name">' +
          escapeHtml(message.toolName || "工具") +
          '</span><span class="tool-status">' +
          escapeHtml(message.toolStatus || "") +
          '</span><span class="tool-summary">' +
          escapeHtml(message.text || "") +
          "</span></div>";
      }
    }
    if (state.running) {
      html += '<div class="running">正在生成…</div>';
    }
    if (snapshot.error) {
      html += '<div class="error-note">' + escapeHtml(snapshot.error) + "</div>";
    }
    for (var p = 0; p < permissions.length; p++) {
      html += renderPermissionCard(permissions[p]);
    }
    els.messages.innerHTML = html;
    if (nearBottom) {
      els.messages.scrollTop = els.messages.scrollHeight;
    }
  }

  var UPLOAD_CHUNK_BYTES = 256 * 1024;
  var MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
  var MAX_FILES = 3;

  function clearSelectedFiles() {
    state.selectedFiles = [];
    renderSelectedFiles();
  }

  function renderSelectedFiles() {
    if (!state.selectedFiles.length) {
      els.composerAttachments.hidden = true;
      els.composerAttachments.innerHTML = "";
      return;
    }
    els.composerAttachments.hidden = false;
    var html = "";
    for (var i = 0; i < state.selectedFiles.length; i++) {
      var file = state.selectedFiles[i].file;
      html +=
        '<span class="composer-attachment"><span>' +
        escapeHtml(file.name) +
        " · " +
        formatBytes(file.size) +
        '</span><button type="button" data-remove-file="' +
        i +
        '" title="移除">×</button></span>';
    }
    els.composerAttachments.innerHTML = html;
  }

  function setUploadStatus(text) {
    if (!text) {
      els.uploadStatus.hidden = true;
      els.uploadStatus.textContent = "";
      return;
    }
    els.uploadStatus.hidden = false;
    els.uploadStatus.textContent = text;
  }

  function arrayBufferToBase64(buffer) {
    var bytes = new Uint8Array(buffer);
    var binary = "";
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function sha256Hex(buffer) {
    return crypto.subtle.digest("SHA-256", buffer).then(function (digest) {
      var bytes = new Uint8Array(digest);
      var hex = "";
      for (var i = 0; i < bytes.length; i++) hex += ("0" + bytes[i].toString(16)).slice(-2);
      return "sha256:" + hex;
    });
  }

  function uploadFile(taskId, file, index, total) {
    return file.arrayBuffer().then(function (buffer) {
      if (buffer.byteLength > MAX_UPLOAD_BYTES) {
        throw new Error(file.name + " 超过 10MB 上限");
      }
      var totalChunks = Math.ceil(buffer.byteLength / UPLOAD_CHUNK_BYTES);
      var uploadId =
        "u" + Date.now() + "-" + index + "-" + Math.random().toString(36).slice(2, 8);
      return sha256Hex(buffer).then(function (checksum) {
        return sendRequest("attachment.upload.begin", {
          taskId: taskId,
          uploadId: uploadId,
          fileName: file.name,
          mime: file.type || "application/octet-stream",
          totalBytes: buffer.byteLength,
          totalChunks: totalChunks,
          checksum: checksum
        }).then(function () {
          var chain = Promise.resolve();
          for (var chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
            (function (current) {
              chain = chain.then(function () {
                var start = current * UPLOAD_CHUNK_BYTES;
                var slice = buffer.slice(
                  start,
                  Math.min(start + UPLOAD_CHUNK_BYTES, buffer.byteLength)
                );
                setUploadStatus(
                  "正在上传 " +
                    (index + 1) +
                    "/" +
                    total +
                    "：" +
                    file.name +
                    "（" +
                    (current + 1) +
                    "/" +
                    totalChunks +
                    "）"
                );
                return sendRequest("attachment.upload.chunk", {
                  taskId: taskId,
                  uploadId: uploadId,
                  chunkIndex: current,
                  dataBase64: arrayBufferToBase64(slice)
                });
              });
            })(chunkIndex);
          }
          return chain
            .then(function () {
              return sendRequest("attachment.upload.commit", {
                taskId: taskId,
                uploadId: uploadId
              });
            })
            .then(function () {
              return {
                uploadId: uploadId,
                fileName: file.name,
                mime: file.type || "application/octet-stream",
                sizeBytes: buffer.byteLength
              };
            });
        });
      });
    });
  }

  function sendPrompt() {
    var text = els.input.value.trim();
    var files = state.selectedFiles.slice();
    if ((!text && !files.length) || !state.activeTaskId || state.sending) return;
    state.sending = true;
    els.send.disabled = true;
    var taskId = state.activeTaskId;
    var uploaded = [];
    var chain = Promise.resolve();
    for (var i = 0; i < files.length; i++) {
      (function (index) {
        chain = chain.then(function () {
          return uploadFile(taskId, files[index].file, index, files.length).then(function (result) {
            uploaded.push(result);
          });
        });
      })(i);
    }
    chain
      .then(function () {
        if (files.length) setUploadStatus("正在发送…");
        var payload = { taskId: taskId, text: text };
        if (uploaded.length) payload.attachments = uploaded;
        return sendRequest("session.prompt", payload, 60000);
      })
      .then(function () {
        els.input.value = "";
        els.input.style.height = "";
        clearSelectedFiles();
        setUploadStatus("");
        pollOnce();
      })
      .catch(function (error) {
        setStatus("发送失败：" + error.message, "err");
        setUploadStatus("");
      })
      .finally(function () {
        state.sending = false;
        els.send.disabled = false;
      });
  }

  function pollOnce() {
    if (!state.activeTaskId || state.polling || document.hidden) return;
    state.polling = true;
    // 轮询同样可能撞上 runtime 冷启动；超时只影响本轮，下一轮会继续。
    sendRequest("session.read", { taskId: state.activeTaskId }, 60000)
      .catch(function () {})
      .finally(function () {
        state.polling = false;
      });
  }

  function startPolling() {
    if (state.pollTimer) return;
    state.pollTimer = setInterval(pollOnce, 2000);
  }

  els.sessions.addEventListener("click", function (event) {
    var target = event.target.closest("[data-task-id]");
    if (target) openSession(target.getAttribute("data-task-id"));
  });
  els.back.addEventListener("click", function () {
    els.layout.classList.remove("show-conversation");
  });
  els.refresh.addEventListener("click", loadSessions);
  els.composer.addEventListener("submit", function (event) {
    event.preventDefault();
    sendPrompt();
  });
  els.input.addEventListener("keydown", function (event) {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      sendPrompt();
    }
  });
  // 输入框随内容增高，最高 160px；与桌面端 composer 的交互保持一致。
  els.input.addEventListener("input", function () {
    els.input.style.height = "auto";
    els.input.style.height = Math.min(els.input.scrollHeight, 160) + "px";
  });
  els.attach.addEventListener("click", function () {
    els.fileInput.click();
  });
  els.fileInput.addEventListener("change", function () {
    var files = Array.prototype.slice.call(els.fileInput.files || []);
    els.fileInput.value = "";
    for (var i = 0; i < files.length; i++) {
      if (state.selectedFiles.length >= MAX_FILES) {
        setStatus("最多一次发送 " + MAX_FILES + " 个附件", "warn");
        break;
      }
      if (files[i].size > MAX_UPLOAD_BYTES) {
        setStatus(files[i].name + " 超过 10MB 上限", "warn");
        continue;
      }
      state.selectedFiles.push({ file: files[i] });
    }
    renderSelectedFiles();
  });
  els.composerAttachments.addEventListener("click", function (event) {
    var button = event.target.closest("[data-remove-file]");
    if (!button) return;
    var index = Number(button.getAttribute("data-remove-file"));
    if (Number.isInteger(index)) {
      state.selectedFiles.splice(index, 1);
      renderSelectedFiles();
    }
  });
  els.messages.addEventListener("click", function (event) {
    var button = event.target.closest("[data-permission-option]");
    if (!button) return;
    var card = button.closest("[data-permission-id]");
    if (!card) return;
    var permissionId = card.getAttribute("data-permission-id");
    var optionId = button.getAttribute("data-permission-option");
    if (!permissionId || !optionId || state.permissionBusy.has(permissionId)) return;
    state.permissionBusy.add(permissionId);
    var buttons = card.querySelectorAll("button");
    for (var i = 0; i < buttons.length; i++) buttons[i].disabled = true;
    sendRequest("permission.respond", {
      taskId: state.activeTaskId,
      permissionRequestId: permissionId,
      optionId: optionId
    })
      .then(function () {
        pollOnce();
      })
      .catch(function (error) {
        setStatus("权限回执失败：" + error.message, "err");
      })
      .finally(function () {
        state.permissionBusy.delete(permissionId);
        state.lastSignature = "";
        pollOnce();
      });
  });

  parseHash();
  if (!state.token || !state.sid) {
    els.gate.hidden = false;
    els.gateText.textContent = "请从桌面端「远程控制」复制完整链接后打开。";
    return;
  }
  els.gate.hidden = true;
  connect();
  startPolling();
})();`;
}
