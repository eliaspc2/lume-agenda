import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize } from 'node:path';

export function startAdminUi(app, { logger = console } = {}) {
  const settings = app.config.settings.adminUi ?? {};
  if (settings.enabled === false) {
    return null;
  }

  const server = createServer((request, response) => {
    void handleRequest({ app, request, response }).catch((error) => {
      logger.error?.('[admin-ui] request failed', error);
      sendJson(response, 500, { error: 'internal_error', message: error.message });
    });
  });

  const host = settings.host ?? '127.0.0.1';
  const port = settings.port ?? 3177;
  server.listen(port, host, () => {
    logger.info?.(`[admin-ui] http://${host}:${port}`);
  });

  return server;
}

async function handleRequest({ app, request, response }) {
  const url = new URL(request.url, 'http://localhost');

  if (request.method === 'GET' && url.pathname === '/') {
    sendHtml(response, renderPage());
    return;
  }

  if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname.startsWith('/assets/')) {
    await servePublicAsset(app, response, url.pathname, request.method);
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/status') {
    sendJson(response, 200, await buildStatus(app));
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/logs') {
    sendJson(response, 200, {
      entries: app.activityLog?.list() ?? [],
    });
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/chat') {
    const body = await readJsonBody(request);
    const message = String(body.message ?? '').trim();
    if (!message) {
      sendJson(response, 400, { error: 'empty_message' });
      return;
    }

    const reply = await app.responder.buildAdminReply({
      messageId: `admin-ui-${Date.now()}`,
      chatJid: app.config.adminJids[0] ?? 'admin-ui@s.whatsapp.net',
      participantJid: app.config.adminJids[0] ?? 'admin-ui@s.whatsapp.net',
      fromMe: false,
      text: message,
      timestamp: new Date().toISOString(),
    });
    sendJson(response, 200, { reply: reply ?? '(sem resposta)' });
    return;
  }

  sendJson(response, 404, { error: 'not_found' });
}

async function servePublicAsset(app, response, pathname, method = 'GET') {
  const assetName = pathname.replace(/^\/assets\//u, '');
  const publicRoot = app.config.paths.publicRoot;
  const assetPath = normalize(join(publicRoot, assetName));
  if (!assetPath.startsWith(publicRoot) || !PUBLIC_ASSET_TYPES.has(assetName)) {
    sendJson(response, 404, { error: 'not_found' });
    return;
  }

  try {
    const content = await readFile(assetPath);
    response.writeHead(200, { 'content-type': PUBLIC_ASSET_TYPES.get(assetName), 'cache-control': 'public, max-age=3600' });
    response.end(method === 'HEAD' ? undefined : content);
  } catch (error) {
    if (error.code === 'ENOENT') {
      sendJson(response, 404, { error: 'not_found' });
      return;
    }
    throw error;
  }
}

async function buildStatus(app) {
  const groups = await app.groupStore.listGroups();
  const authorized = new Set(app.config.settings.assistant.authorizedGroupJids ?? []);
  const activityEntries = app.activityLog?.list() ?? [];

  return {
    now: new Date().toISOString(),
    root: app.config.paths.root,
    whatsapp: {
      enabled: app.config.settings.whatsapp.enabled,
      connected: Boolean(app.whatsappGateway.socket),
      selfJids: await app.whatsappGateway.getSelfJids(),
      logEventCount: activityEntries.length,
    },
    assistant: {
      llmEnabled: app.llm.enabled,
      nameTags: app.config.settings.assistant.nameTags,
    },
    admin: {
      jids: app.config.adminJids,
    },
    groups: groups.map((group) => ({
      ...group,
      authorized: authorized.size === 0 ? group.enabled !== false : authorized.has(group.jid),
    })),
  };
}

function renderPage() {
  return `<!doctype html>
<html lang="pt">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Lume Agenda</title>
  <link rel="icon" href="/assets/favicon.ico" sizes="any">
  <link rel="icon" href="/assets/favicon.png" type="image/png">
  <link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
  <style>
    :root { color-scheme: light; --bg:#f7f8fa; --panel:#ffffff; --text:#18202a; --muted:#687385; --line:#dfe4ea; --accent:#1267d8; --ok:#0f8a4b; --warn:#b26a00; --bad:#b42318; }
    * { box-sizing: border-box; }
    body { margin:0; font:14px/1.45 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color:var(--text); background:var(--bg); }
    header { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:16px 20px; border-bottom:1px solid var(--line); background:var(--panel); position:sticky; top:0; z-index:2; }
    .brand { display:flex; align-items:center; gap:12px; }
    .brand img { width:36px; height:36px; border-radius:8px; }
    h1 { font-size:18px; margin:0; }
    main { display:grid; grid-template-columns: 360px 1fr; gap:16px; padding:16px; max-width:1500px; margin:0 auto; }
    section { background:var(--panel); border:1px solid var(--line); border-radius:8px; min-width:0; }
    section h2 { font-size:13px; text-transform:uppercase; letter-spacing:.04em; color:var(--muted); margin:0; padding:12px 14px; border-bottom:1px solid var(--line); }
    .stack { display:grid; gap:16px; align-content:start; }
    .body { padding:14px; }
    .kv { display:grid; grid-template-columns: 120px 1fr; gap:6px 10px; }
    .kv dt { color:var(--muted); }
    .kv dd { margin:0; overflow-wrap:anywhere; }
    .pill { display:inline-flex; align-items:center; height:22px; padding:0 8px; border-radius:999px; font-size:12px; border:1px solid var(--line); background:#f9fafb; }
    .ok { color:var(--ok); border-color:#b7e4cb; background:#effaf3; }
    .bad { color:var(--bad); border-color:#f4b9b4; background:#fff3f2; }
    .warn { color:var(--warn); border-color:#ffd89a; background:#fff8e8; }
    table { width:100%; border-collapse:collapse; }
    th, td { text-align:left; padding:9px 10px; border-bottom:1px solid var(--line); vertical-align:top; }
    th { font-size:12px; color:var(--muted); font-weight:600; background:#fbfcfd; }
    code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    pre { white-space:pre-wrap; word-break:break-word; margin:0; padding:14px; max-height:520px; overflow:auto; background:#111827; color:#dbeafe; border-radius:0 0 8px 8px; font-size:12px; }
    textarea { width:100%; min-height:96px; resize:vertical; border:1px solid var(--line); border-radius:6px; padding:10px; font:inherit; }
    button { border:1px solid #0d58b7; background:var(--accent); color:white; border-radius:6px; padding:8px 12px; font-weight:600; cursor:pointer; }
    button.secondary { background:white; color:var(--text); border-color:var(--line); }
    .actions { display:flex; gap:8px; align-items:center; margin-top:10px; }
    .reply { margin-top:12px; padding:12px; background:#f5f8ff; border:1px solid #d9e6ff; border-radius:6px; white-space:pre-wrap; }
    .row-muted { color:var(--muted); font-size:12px; }
    .topline { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
    @media (max-width: 900px) { main { grid-template-columns:1fr; } header { align-items:flex-start; flex-direction:column; } }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <img src="/assets/favicon-64.png" alt="">
      <div>
        <h1>Lume Agenda</h1>
        <div class="row-muted">Painel local de estado, grupos, LLM e log WhatsApp</div>
      </div>
    </div>
    <div class="topline">
      <span id="waState" class="pill warn">WhatsApp</span>
      <span id="llmState" class="pill warn">LLM</span>
      <button class="secondary" id="refreshBtn">Atualizar</button>
    </div>
  </header>
  <main>
    <div class="stack">
      <section>
        <h2>Estado</h2>
        <div class="body"><dl class="kv" id="statusBox"></dl></div>
      </section>
      <section>
        <h2>Admin</h2>
        <div class="body" id="adminBox"></div>
      </section>
      <section>
        <h2>Falar com a LLM</h2>
        <div class="body">
          <textarea id="chatInput" placeholder="Escreve aqui como admin..."></textarea>
          <div class="actions">
            <button id="sendBtn">Enviar</button>
            <span id="chatState" class="row-muted"></span>
          </div>
          <div id="chatReply" class="reply" hidden></div>
        </div>
      </section>
    </div>
    <div class="stack">
      <section>
        <h2>Grupos</h2>
        <div class="body" style="padding:0"><table>
          <thead><tr><th>Nome</th><th>JID</th><th>Curso</th><th>Autorizado</th><th>Ativo</th></tr></thead>
          <tbody id="groupsBody"></tbody>
        </table></div>
      </section>
      <section>
        <h2>Log de atividade</h2>
        <pre id="activityLog">A carregar...</pre>
      </section>
    </div>
  </main>
  <script>
    const $ = (id) => document.getElementById(id);

    async function json(path, options) {
      const response = await fetch(path, options);
      if (!response.ok) throw new Error(await response.text());
      return response.json();
    }

    function pill(element, ok, label) {
      element.className = 'pill ' + (ok ? 'ok' : 'bad');
      element.textContent = label;
    }

    function renderStatus(status) {
      pill($('waState'), status.whatsapp.connected, status.whatsapp.connected ? 'WhatsApp ligado' : 'WhatsApp desligado');
      pill($('llmState'), status.assistant.llmEnabled, status.assistant.llmEnabled ? 'LLM ligada' : 'LLM desligada');
      $('statusBox').innerHTML = [
        ['Agora', status.now],
        ['Projeto', status.root],
        ['WhatsApp', status.whatsapp.enabled ? 'ativo' : 'desativado'],
        ['Self JIDs', status.whatsapp.selfJids.join('\\n') || '-'],
        ['Eventos log', String(status.whatsapp.logEventCount)],
        ['Tags', status.assistant.nameTags.join(', ')],
      ].map(([k, v]) => '<dt>' + escapeHtml(k) + '</dt><dd>' + escapeHtml(v) + '</dd>').join('');
      $('adminBox').innerHTML = status.admin.jids.map((jid) => '<div><code>' + escapeHtml(jid) + '</code></div>').join('') || '<span class="row-muted">Sem admin configurado</span>';
      $('groupsBody').innerHTML = status.groups.map((group) => '<tr>'
        + '<td>' + escapeHtml(group.name) + '</td>'
        + '<td><code>' + escapeHtml(group.jid) + '</code></td>'
        + '<td>' + escapeHtml(group.courseId || '-') + '</td>'
        + '<td><span class="pill ' + (group.authorized ? 'ok' : 'bad') + '">' + (group.authorized ? 'sim' : 'não') + '</span></td>'
        + '<td><span class="pill ' + (group.enabled === false ? 'bad' : 'ok') + '">' + (group.enabled === false ? 'não' : 'sim') + '</span></td>'
        + '</tr>').join('');
    }

    async function refresh() {
      const [status, logs] = await Promise.all([json('/api/status'), json('/api/logs')]);
      renderStatus(status);
      $('activityLog').textContent = formatActivityLog(logs.entries);
    }

    async function sendChat() {
      const message = $('chatInput').value.trim();
      if (!message) return;
      $('chatState').textContent = 'A gerar...';
      $('chatReply').hidden = true;
      try {
        const result = await json('/api/chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ message }),
        });
        $('chatReply').textContent = result.reply;
        $('chatReply').hidden = false;
      } finally {
        $('chatState').textContent = '';
      }
    }

    function escapeHtml(value) {
      return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
    }

    function formatActivityLog(entries) {
      if (!entries.length) return 'Ainda não há eventos nesta execução.';
      return entries.map((entry) => {
        const lines = ['[' + entry.at + '] ' + entry.type];
        for (const [key, value] of Object.entries(entry)) {
          if (key === 'id' || key === 'at' || key === 'type') continue;
          lines.push('  ' + key + ': ' + formatLogValue(value));
        }
        return lines.join('\\n');
      }).join('\\n\\n');
    }

    function formatLogValue(value) {
      if (typeof value === 'string') return value;
      return JSON.stringify(value);
    }

    $('refreshBtn').addEventListener('click', refresh);
    $('sendBtn').addEventListener('click', sendChat);
    $('chatInput').addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) sendChat();
    });
    refresh();
    setInterval(refresh, 5000);
  </script>
</body>
</html>`;
}

const PUBLIC_ASSET_TYPES = new Map([
  ['favicon.ico', 'image/x-icon'],
  ['favicon.png', 'image/png'],
  ['favicon-32.png', 'image/png'],
  ['favicon-64.png', 'image/png'],
  ['apple-touch-icon.png', 'image/png'],
]);

async function readJsonBody(request) {
  const chunks = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

function sendHtml(response, html) {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(html);
}

function sendJson(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value, null, 2));
}
