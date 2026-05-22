import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize } from 'node:path';

import { readJson, writeJson } from '../storage/json-store.js';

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

  if (request.method === 'POST' && url.pathname === '/api/toggle') {
    const body = await readJsonBody(request);
    await applyToggle(app, body);
    sendJson(response, 200, await buildStatus(app));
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

async function applyToggle(app, body) {
  const target = String(body.target ?? '');
  const enabled = Boolean(body.enabled);

  if (target === 'llm') {
    await updateSettings(app, (settings) => {
      settings.assistant ??= {};
      settings.assistant.llm ??= {};
      settings.assistant.llm.enabled = enabled;
      app.config.settings.assistant.llm ??= {};
      app.config.settings.assistant.llm.enabled = enabled;
      app.llm.enabled = enabled;
    });
    app.activityLog?.append('admin.toggle', { target, enabled });
    return;
  }

  if (target === 'whatsapp') {
    await updateSettings(app, (settings) => {
      settings.whatsapp ??= {};
      settings.whatsapp.enabled = enabled;
      app.config.settings.whatsapp.enabled = enabled;
    });
    if (enabled) {
      await app.whatsappGateway.start();
    } else {
      await app.whatsappGateway.stop();
    }
    app.activityLog?.append('admin.toggle', { target, enabled });
    return;
  }

  if (target === 'group-enabled') {
    const jid = String(body.jid ?? '').trim();
    if (!jid) {
      throw new Error('missing_group_jid');
    }
    const groups = await app.groupStore.readGroups();
    const group = groups.groups.find((candidate) => candidate.jid === jid);
    if (!group) {
      throw new Error('unknown_group');
    }
    group.enabled = enabled;
    group.updatedAt = new Date().toISOString();
    await writeJson(app.config.paths.groupsPath, groups);
    app.activityLog?.append('admin.toggle', { target, jid, enabled });
    return;
  }

  if (target === 'group-authorized') {
    const jid = String(body.jid ?? '').trim();
    if (!jid) {
      throw new Error('missing_group_jid');
    }
    await updateSettings(app, (settings) => {
      settings.assistant ??= {};
      const current = new Set(settings.assistant.authorizedGroupJids ?? []);
      if (enabled) {
        current.add(jid);
      } else {
        current.delete(jid);
      }
      settings.assistant.authorizedGroupJids = [...current].sort();
      app.config.settings.assistant.authorizedGroupJids = settings.assistant.authorizedGroupJids;
    });
    app.activityLog?.append('admin.toggle', { target, jid, enabled });
    return;
  }

  throw new Error('unknown_toggle_target');
}

async function updateSettings(app, update) {
  const settings = await readJson(app.config.paths.settingsPath, {});
  update(settings);
  await writeJson(app.config.paths.settingsPath, settings);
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
      logFilePath: app.activityLog?.filePath ?? null,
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
    .switch { display:inline-grid; grid-template-columns:18px auto; align-items:center; gap:6px; min-height:26px; border:1px solid var(--line); border-radius:999px; padding:2px 9px 2px 3px; background:#fff; color:var(--muted); font-size:12px; font-weight:700; cursor:pointer; }
    .switch::before { content:""; width:18px; height:18px; border-radius:999px; background:#c6ccd6; box-shadow:inset 0 0 0 1px rgba(0,0,0,.08); }
    .switch.on { color:var(--ok); border-color:#b7e4cb; background:#effaf3; }
    .switch.on::before { background:var(--ok); }
    .switch.off { color:var(--bad); border-color:#f4b9b4; background:#fff3f2; }
    .switch:disabled { opacity:.55; cursor:wait; }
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
      <button id="waState" class="switch" type="button" aria-pressed="false">WhatsApp</button>
      <button id="llmState" class="switch" type="button" aria-pressed="false">LLM</button>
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
        <div class="body" style="padding-bottom:0">
          <div class="actions" style="margin-top:0">
            <button class="secondary" id="logOrderBtn">Mais antigo em cima</button>
            <span class="row-muted">Agrupado por mensagem</span>
          </div>
        </div>
        <pre id="activityLog">A carregar...</pre>
      </section>
    </div>
  </main>
  <script>
    const $ = (id) => document.getElementById(id);
    let newestFirst = false;

    async function json(path, options) {
      const response = await fetch(path, options);
      if (!response.ok) throw new Error(await response.text());
      return response.json();
    }

    function pill(element, ok, label) {
      element.className = 'pill ' + (ok ? 'ok' : 'bad');
      element.textContent = label;
    }

    function switchButton(element, on, label, title) {
      element.className = 'switch ' + (on ? 'on' : 'off');
      element.textContent = label + ' ' + (on ? 'on' : 'off');
      element.setAttribute('aria-pressed', on ? 'true' : 'false');
      element.title = title || '';
      element.dataset.enabled = on ? 'true' : 'false';
    }

    function renderStatus(status) {
      switchButton(
        $('waState'),
        status.whatsapp.enabled,
        'WhatsApp',
        status.whatsapp.connected ? 'WhatsApp ligado e configurado como ativo' : 'WhatsApp configurado como desligado ou ainda sem ligação'
      );
      switchButton($('llmState'), status.assistant.llmEnabled, 'LLM', 'Liga/desliga respostas geradas pelo Codex');
      $('statusBox').innerHTML = [
        ['Agora', status.now],
        ['Projeto', status.root],
        ['WhatsApp', status.whatsapp.enabled ? 'ativo' : 'desativado'],
        ['Self JIDs', status.whatsapp.selfJids.join('\\n') || '-'],
        ['Eventos log', String(status.whatsapp.logEventCount)],
        ['Ficheiro log', status.whatsapp.logFilePath || '-'],
        ['Tags', status.assistant.nameTags.join(', ')],
      ].map(([k, v]) => '<dt>' + escapeHtml(k) + '</dt><dd>' + escapeHtml(v) + '</dd>').join('');
      $('adminBox').innerHTML = status.admin.jids.map((jid) => '<div><code>' + escapeHtml(jid) + '</code></div>').join('') || '<span class="row-muted">Sem admin configurado</span>';
      $('groupsBody').innerHTML = status.groups.map((group) => '<tr>'
        + '<td>' + escapeHtml(group.name) + '</td>'
        + '<td><code>' + escapeHtml(group.jid) + '</code></td>'
        + '<td>' + escapeHtml(group.courseId || '-') + '</td>'
        + '<td><button class="switch ' + (group.authorized ? 'on' : 'off') + '" type="button" data-toggle="group-authorized" data-jid="' + escapeHtml(group.jid) + '" data-enabled="' + (group.authorized ? 'true' : 'false') + '" aria-pressed="' + (group.authorized ? 'true' : 'false') + '">Autorizado ' + (group.authorized ? 'on' : 'off') + '</button></td>'
        + '<td><button class="switch ' + (group.enabled === false ? 'off' : 'on') + '" type="button" data-toggle="group-enabled" data-jid="' + escapeHtml(group.jid) + '" data-enabled="' + (group.enabled === false ? 'false' : 'true') + '" aria-pressed="' + (group.enabled === false ? 'false' : 'true') + '">Ativo ' + (group.enabled === false ? 'off' : 'on') + '</button></td>'
        + '</tr>').join('');
    }

    async function toggle(target, enabled, jid, button) {
      if (button) button.disabled = true;
      try {
        await json('/api/toggle', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ target, enabled, jid }),
        });
        await refresh();
      } finally {
        if (button) button.disabled = false;
      }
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
      const ordered = [...entries].sort((left, right) => Date.parse(left.at) - Date.parse(right.at));
      const buckets = new Map();
      for (const entry of ordered) {
        const key = entry.messageId || entry.id;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(entry);
      }
      const groups = [...buckets.values()];
      if (newestFirst) groups.reverse();
      return groups.map(formatMessageFlow).join('\\n\\n' + '-'.repeat(72) + '\\n\\n');
    }

    function formatLogValue(value) {
      if (typeof value === 'string') return value;
      return JSON.stringify(value);
    }

    function formatMessageFlow(entries) {
      const first = entries[0];
      const inbound = entries.find((entry) => entry.type === 'whatsapp.inbound');
      const decision = entries.find((entry) => entry.type === 'assistant.decision');
      const outbound = entries.find((entry) => entry.type === 'whatsapp.outbound');
      const llmRequests = entries.filter((entry) => entry.type === 'llm.request');
      const llmResponses = entries.filter((entry) => entry.type === 'llm.response');
      const replyBuilt = entries.find((entry) => entry.type === 'assistant.reply_built');
      const fallback = entries.find((entry) => entry.type === 'llm.fallback');
      const started = Date.parse(entries[0].at);
      const finished = Date.parse(entries[entries.length - 1].at);
      const duration = Number.isFinite(started) && Number.isFinite(finished) ? ' · ' + ((finished - started) / 1000).toFixed(1) + 's' : '';
      const lines = [
        'Mensagem ' + (first.messageId || first.id) + duration,
        'Chat: ' + (first.chatJid || '-'),
      ];

      if (inbound) {
        lines.push('Recebida de ' + (inbound.pushName || inbound.participantJid || '-') + ':');
        lines.push(indent(inbound.text || '(sem texto)', 2));
      }

      if (decision) {
        lines.push('Decisão: ' + (decision.allowed ? 'aceite' : 'ignorada') + ' · motivo: ' + decision.reason);
      }

      for (const request of llmRequests) {
        lines.push('LLM pedido #' + request.attempt + ' · prompt: ' + request.promptChars + ' caracteres' + (request.retryReason ? ' · retry: ' + request.retryReason : ''));
        const response = llmResponses.find((candidate) => candidate.attempt === request.attempt);
        if (response) {
          lines.push('LLM resposta #' + response.attempt + ' · ' + (response.ok ? 'aceite' : 'rejeitada') + (response.reason ? ' · ' + response.reason : '') + ':');
          lines.push(indent(response.text || '(vazia)', 2));
        }
      }

      if (fallback) {
        lines.push('Fallback: usado · motivo: ' + fallback.reason);
      }

      if (replyBuilt) {
        lines.push('Resposta final ' + (replyBuilt.hasReply ? 'criada' : 'sem resposta') + ':');
        lines.push(indent(replyBuilt.text || '(sem texto)', 2));
      }

      if (outbound) {
        lines.push('Enviada para WhatsApp:');
        lines.push(indent(outbound.text || '(sem texto)', 2));
      }

      const other = entries.filter((entry) => ![
        'whatsapp.inbound',
        'assistant.decision',
        'llm.request',
        'llm.response',
        'llm.fallback',
        'assistant.reply_built',
        'whatsapp.outbound',
      ].includes(entry.type));
      if (other.length) {
        lines.push('Outros eventos: ' + other.map((entry) => entry.type + '@' + new Date(entry.at).toLocaleTimeString('pt-PT')).join(', '));
      }

      return lines.join('\\n');
    }

    function indent(text, spaces) {
      const prefix = ' '.repeat(spaces);
      return String(text).split('\\n').map((line) => prefix + line).join('\\n');
    }

    $('refreshBtn').addEventListener('click', refresh);
    $('waState').addEventListener('click', (event) => toggle('whatsapp', $('waState').dataset.enabled !== 'true', null, event.currentTarget));
    $('llmState').addEventListener('click', (event) => toggle('llm', $('llmState').dataset.enabled !== 'true', null, event.currentTarget));
    $('groupsBody').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-toggle]');
      if (!button) return;
      toggle(button.dataset.toggle, button.dataset.enabled !== 'true', button.dataset.jid, button);
    });
    $('logOrderBtn').addEventListener('click', () => {
      newestFirst = !newestFirst;
      $('logOrderBtn').textContent = newestFirst ? 'Mais recente em cima' : 'Mais antigo em cima';
      refresh();
    });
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
