export const APP_HTML = String.raw`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>Webmail</title>
  <style>
    :root {
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #111;
      background: #f5f5f3;
    }
    * { box-sizing: border-box; }
    body { margin: 0; }
    button, input, textarea { font: inherit; }
    button { cursor: pointer; }
    .app { min-height: 100vh; display: grid; grid-template-columns: 290px minmax(0, 1fr); }
    .sidebar { background: #fff; border-right: 1px solid #deded9; padding: 20px; }
    .brand { font-size: 15px; font-weight: 700; letter-spacing: -.02em; }
    .identity { margin: 6px 0 22px; color: #6b6b66; font-size: 12px; overflow-wrap: anywhere; }
    .primary { width: 100%; border: 0; border-radius: 8px; padding: 11px 14px; background: #111; color: #fff; }
    .nav { display: grid; gap: 4px; margin: 18px 0; }
    .nav button { text-align: left; border: 0; border-radius: 7px; padding: 9px 10px; background: transparent; color: #444; }
    .nav button.active { background: #efefeb; color: #111; font-weight: 600; }
    .list { border-top: 1px solid #ecece8; }
    .message-item { width: 100%; border: 0; border-bottom: 1px solid #ecece8; padding: 12px 2px; background: transparent; text-align: left; }
    .message-item.unread .subject { font-weight: 700; }
    .subject { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .meta { display: block; margin-top: 4px; color: #777; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .main { padding: 32px; min-width: 0; }
    .panel { max-width: 900px; min-height: 380px; margin: 0 auto; border: 1px solid #deded9; border-radius: 12px; background: #fff; padding: 26px; }
    .empty { color: #777; }
    .row { display: flex; align-items: flex-start; justify-content: space-between; gap: 18px; }
    h1, h2 { margin: 0; letter-spacing: -.025em; }
    h2 { font-size: 22px; }
    .small { color: #777; font-size: 12px; }
    .headers { margin: 16px 0; padding-bottom: 16px; border-bottom: 1px solid #ecece8; color: #555; font-size: 13px; line-height: 1.6; }
    .body { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.6; }
    .attachments { margin-top: 24px; padding-top: 18px; border-top: 1px solid #ecece8; }
    .attachments a { display: inline-block; margin: 8px 8px 0 0; padding: 8px 10px; border: 1px solid #d8d8d3; border-radius: 7px; color: #111; text-decoration: none; }
    label { display: block; margin-top: 15px; font-size: 13px; font-weight: 600; }
    input, textarea { width: 100%; margin-top: 7px; padding: 11px 12px; border: 1px solid #d1d1cc; border-radius: 8px; background: #fff; }
    textarea { min-height: 240px; resize: vertical; }
    .actions { display: flex; gap: 10px; margin-top: 18px; }
    .secondary { border: 1px solid #d1d1cc; border-radius: 8px; padding: 10px 13px; background: #fff; color: #111; }
    .status { margin-top: 12px; color: #666; font-size: 13px; }
    @media (max-width: 760px) {
      .app { grid-template-columns: 1fr; }
      .sidebar { border-right: 0; border-bottom: 1px solid #deded9; }
      .main { padding: 16px; }
      .panel { padding: 20px; }
    }
  </style>
</head>
<body>
  <div class="app">
    <aside class="sidebar">
      <div class="brand">Cloudflare Webmail</div>
      <div id="identity" class="identity">Cargando sesión…</div>
      <button class="primary" id="composeButton">Nuevo correo</button>
      <div class="nav">
        <button id="inboxButton" class="active">Recibidos</button>
        <button id="sentButton">Enviados</button>
      </div>
      <div id="messageList" class="list"></div>
    </aside>
    <main class="main">
      <section id="view" class="panel"><p class="empty">Selecciona un mensaje.</p></section>
    </main>
  </div>
  <script>
    (function () {
      var state = { folder: "inbox", user: null };

      function escapeHtml(value) {
        return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
          return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char];
        });
      }

      function formatDate(value) {
        try { return new Date(value).toLocaleString(); } catch (_) { return value || ""; }
      }

      async function api(path, options) {
        var response = await fetch(path, options || {});
        var data = await response.json().catch(function () { return {}; });
        if (!response.ok) throw new Error(data.error || "Solicitud fallida");
        return data;
      }

      function setFolder(folder) {
        state.folder = folder;
        document.getElementById("inboxButton").classList.toggle("active", folder === "inbox");
        document.getElementById("sentButton").classList.toggle("active", folder === "sent");
        loadMessages();
      }

      async function loadSession() {
        var data = await api("/api/session");
        state.user = data;
        document.getElementById("identity").textContent = data.email;
      }

      async function loadMessages() {
        var list = document.getElementById("messageList");
        list.innerHTML = '<p class="small">Cargando…</p>';
        try {
          var data = await api("/api/messages?folder=" + encodeURIComponent(state.folder));
          var messages = data.messages || [];
          if (!messages.length) {
            list.innerHTML = '<p class="small">No hay mensajes.</p>';
            return;
          }
          list.innerHTML = messages.map(function (message) {
            var peer = message.direction === "inbound"
              ? message.sender
              : (message.to || []).join(", ");
            return '<button class="message-item ' + (message.is_read ? '' : 'unread') + '" data-id="' + escapeHtml(message.id) + '">' +
              '<span class="subject">' + escapeHtml(message.subject || "(sin asunto)") + '</span>' +
              '<span class="meta">' + escapeHtml(peer) + ' · ' + escapeHtml(formatDate(message.received_at)) + '</span>' +
            '</button>';
          }).join("");
          Array.prototype.forEach.call(list.querySelectorAll("[data-id]"), function (button) {
            button.addEventListener("click", function () { openMessage(button.getAttribute("data-id")); });
          });
        } catch (error) {
          list.innerHTML = '<p class="small">' + escapeHtml(error.message) + '</p>';
        }
      }

      async function openMessage(id) {
        var view = document.getElementById("view");
        view.innerHTML = '<p class="empty">Cargando mensaje…</p>';
        try {
          var message = await api("/api/messages/" + encodeURIComponent(id));
          var attachments = (message.attachments || []).map(function (attachment) {
            return '<a href="/api/attachments/' + encodeURIComponent(attachment.id) + '">' +
              escapeHtml(attachment.filename) + ' · ' + escapeHtml(String(attachment.byte_size)) + ' bytes</a>';
          }).join("");
          view.innerHTML =
            '<div class="row"><h2>' + escapeHtml(message.subject || "(sin asunto)") + '</h2>' +
            '<span class="small">' + escapeHtml(formatDate(message.received_at)) + '</span></div>' +
            '<div class="headers">De: ' + escapeHtml(message.sender) +
            '<br>Para: ' + escapeHtml((message.to || []).join(", ")) +
            (message.cc && message.cc.length ? '<br>CC: ' + escapeHtml(message.cc.join(", ")) : '') +
            '</div>' +
            '<div class="body">' + escapeHtml(message.text_body || "") + '</div>' +
            (attachments ? '<div class="attachments"><strong>Adjuntos</strong><br>' + attachments + '</div>' : '') +
            '<div class="actions"><button class="secondary" id="deleteMessage">Eliminar</button></div>';
          document.getElementById("deleteMessage").addEventListener("click", function () { deleteMessage(id); });
          loadMessages();
        } catch (error) {
          view.innerHTML = '<p class="empty">' + escapeHtml(error.message) + '</p>';
        }
      }

      async function deleteMessage(id) {
        if (!confirm("¿Eliminar este mensaje?")) return;
        await api("/api/messages/" + encodeURIComponent(id), { method: "DELETE" });
        document.getElementById("view").innerHTML = '<p class="empty">Mensaje eliminado.</p>';
        loadMessages();
      }

      function compose() {
        var view = document.getElementById("view");
        view.innerHTML =
          '<h2>Nuevo correo</h2>' +
          '<label for="to">Para</label><input id="to" placeholder="persona@ejemplo.com">' +
          '<label for="subject">Asunto</label><input id="subject">' +
          '<label for="text">Mensaje</label><textarea id="text"></textarea>' +
          '<div class="actions"><button class="primary" id="sendButton">Enviar</button></div>' +
          '<div id="sendStatus" class="status"></div>';
        document.getElementById("sendButton").addEventListener("click", sendMessage);
      }

      async function sendMessage() {
        var button = document.getElementById("sendButton");
        var status = document.getElementById("sendStatus");
        button.disabled = true;
        status.textContent = "Enviando…";
        try {
          await api("/api/send", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              to: document.getElementById("to").value.split(",").map(function (item) { return item.trim(); }).filter(Boolean),
              subject: document.getElementById("subject").value,
              text: document.getElementById("text").value
            })
          });
          status.textContent = "Mensaje enviado.";
          setFolder("sent");
        } catch (error) {
          status.textContent = error.message;
        } finally {
          button.disabled = false;
        }
      }

      document.getElementById("composeButton").addEventListener("click", compose);
      document.getElementById("inboxButton").addEventListener("click", function () { setFolder("inbox"); });
      document.getElementById("sentButton").addEventListener("click", function () { setFolder("sent"); });

      loadSession().then(loadMessages).catch(function (error) {
        document.getElementById("identity").textContent = error.message;
      });
    }());
  </script>
</body>
</html>`;
