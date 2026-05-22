import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize } from 'node:path';

import { readJson, writeJson, writeText } from '../storage/json-store.js';
import { normaliseAdminIdentifiers } from '../config/config.js';
import { sameJid } from '../assistant/policy.js';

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

  if (request.method === 'POST' && url.pathname === '/api/whatsapp-session') {
    const body = await readJsonBody(request);
    const action = String(body.action ?? '');
    if (action === 'reconnect') {
      await updateSettings(app, (settings) => {
        settings.whatsapp ??= {};
        settings.whatsapp.enabled = true;
        app.config.settings.whatsapp.enabled = true;
      });
      await app.whatsappGateway.stop();
      await app.whatsappGateway.start();
      app.activityLog?.append('whatsapp.session_reconnect', {});
      sendJson(response, 200, await buildStatus(app));
      return;
    }

    if (action === 'reset-auth') {
      await updateSettings(app, (settings) => {
        settings.whatsapp ??= {};
        settings.whatsapp.enabled = true;
        app.config.settings.whatsapp.enabled = true;
      });
      if (typeof app.whatsappGateway.resetAuth !== 'function') {
        sendJson(response, 400, { error: 'unsupported_gateway' });
        return;
      }
      await app.whatsappGateway.resetAuth();
      app.activityLog?.append('whatsapp.session_reset', {
        authDir: app.whatsappGateway.getConnectionState?.().authDir ?? app.config.settings.whatsapp.authDir,
      });
      sendJson(response, 200, await buildStatus(app));
      return;
    }

    sendJson(response, 400, { error: 'unknown_whatsapp_session_action' });
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/admin') {
    const body = await readJsonBody(request);
    const identifiers = String(body.identifiers ?? '').trim();
    const adminJids = normaliseAdminIdentifiers(identifiers);
    if (adminJids.length === 0) {
      sendJson(response, 400, { error: 'empty_admin' });
      return;
    }
    await writeText(app.config.paths.adminPhonePath, identifiers);
    app.config.adminJids = adminJids;
    app.config.adminJid = adminJids[0] ?? null;
    app.activityLog?.append('admin.updated', { adminJids });
    sendJson(response, 200, await buildStatus(app));
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/course') {
    const body = await readJsonBody(request);
    const courseId = String(body.courseId ?? '').trim().toUpperCase();
    const name = String(body.name ?? '').trim();
    if (!courseId || !name) {
      sendJson(response, 400, { error: 'invalid_course' });
      return;
    }
    const current = await app.courseStore.requireCourse(courseId);
    const course = await app.courseStore.upsertCourse({ ...current, courseId, name });
    app.activityLog?.append('course.updated', { courseId: course.courseId, name: course.name });
    sendJson(response, 200, await buildStatus(app));
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/group') {
    const body = await readJsonBody(request);
    const jid = String(body.jid ?? '').trim();
    const name = String(body.name ?? '').trim();
    if (!jid || !name) {
      sendJson(response, 400, { error: 'invalid_group' });
      return;
    }
    const groups = await app.groupStore.readGroups();
    const group = groups.groups.find((candidate) => candidate.jid === jid);
    if (!group) {
      sendJson(response, 404, { error: 'unknown_group' });
      return;
    }
    group.name = name;
    group.updatedAt = new Date().toISOString();
    groups.groups.sort((left, right) => left.name.localeCompare(right.name));
    await writeJson(app.config.paths.groupsPath, groups);
    app.activityLog?.append('group.updated', { jid: group.jid, name: group.name, courseId: group.courseId });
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

  if (request.method === 'POST' && url.pathname === '/api/codex-chat') {
    const body = await readJsonBody(request);
    const message = String(body.message ?? '').trim();
    const files = normalizeUploadedFiles(body.files);
    if (!message && files.length === 0) {
      sendJson(response, 400, { error: 'empty_message' });
      return;
    }
    if (!app.llm?.enabled) {
      sendJson(response, 409, { error: 'llm_disabled', message: 'Codex/LLM desligado no painel.' });
      return;
    }

    const prompt = buildDirectCodexPrompt({ app, message, files });
    const messageId = `admin-ui-direct-${Date.now()}`;
    app.activityLog?.append('codex.direct_request', {
      chatJid: 'admin-ui',
      messageId,
      promptChars: prompt.length,
      fileCount: files.length,
      files: files.map((file) => ({ name: file.name, type: file.type, size: file.size, textChars: file.text.length })),
    });
    const reply = await app.llm.generate(prompt);
    app.activityLog?.append('codex.direct_response', {
      chatJid: 'admin-ui',
      messageId,
      ok: Boolean(reply),
      text: reply ?? null,
    });
    sendJson(response, 200, { reply: reply || '(sem resposta do Codex)' });
    return;
  }

  sendJson(response, 404, { error: 'not_found' });
}

function normalizeUploadedFiles(input) {
  const files = Array.isArray(input) ? input : [];
  return files.slice(0, 10).map((file) => ({
    name: String(file.name ?? 'ficheiro-sem-nome').slice(0, 240),
    type: String(file.type ?? 'application/octet-stream').slice(0, 120),
    size: Number.isFinite(file.size) ? file.size : 0,
    text: String(file.text ?? '').slice(0, 1_000_000),
  }));
}

function buildDirectCodexPrompt({ app, message, files }) {
  const fileBlocks = files.map((file, index) => [
    `--- Ficheiro ${index + 1}: ${file.name} ---`,
    `Tipo: ${file.type || 'desconhecido'}`,
    `Tamanho declarado: ${file.size} bytes`,
    '',
    file.text || '(sem texto extraído pelo browser)',
  ].join('\n'));

  return [
    'És o Codex a responder diretamente ao admin no painel local do Lume Agenda.',
    'Responde em Português de Portugal, de forma útil e direta.',
    'Esta conversa é administrativa e não é uma mensagem WhatsApp do Lume.',
    `Repositório atual: ${app.config.paths.root}`,
    `Sandbox configurada: ${app.llm.sandbox ?? 'read-only'}`,
    '',
    fileBlocks.length ? 'Ficheiros anexados:' : 'Ficheiros anexados: nenhum.',
    ...fileBlocks,
    '',
    'Pedido do admin:',
    message || '(sem texto; usa os ficheiros anexados)',
  ].join('\n');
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
  const courses = await app.courseStore.listCourses();
  const courseNames = new Map(courses.map((course) => [course.courseId, course.name]));
  const authorized = new Set(app.config.settings.assistant.authorizedGroupJids ?? []);
  const activityEntries = app.activityLog?.list() ?? [];
  const adminNames = await resolveAdminNames(app, app.config.adminJids);
  const groupStatuses = await Promise.all(groups.map(async (group) => {
    const groupCalendar = await app.calendarStore.readCalendar(group.jid);
    const groupCalendarEventCount = (groupCalendar.events ?? []).filter((event) => event.status !== 'cancelled').length;
    return {
      ...group,
      courseName: group.courseId ? courseNames.get(group.courseId) ?? null : null,
      groupCalendarEventCount,
      hasGroupCalendar: groupCalendarEventCount > 0,
      authorized: authorized.size === 0 ? group.enabled !== false : authorized.has(group.jid),
    };
  }));

  return {
    now: new Date().toISOString(),
    root: app.config.paths.root,
    whatsapp: {
      enabled: app.config.settings.whatsapp.enabled,
      connected: Boolean(app.whatsappGateway.socket),
      selfJids: await app.whatsappGateway.getSelfJids(),
      logEventCount: activityEntries.length,
      logFilePath: app.activityLog?.filePath ?? null,
      connection: app.whatsappGateway.getConnectionState?.() ?? null,
    },
    assistant: {
      llmEnabled: app.llm.enabled,
      nameTags: app.config.settings.assistant.nameTags,
    },
    admin: {
      jids: app.config.adminJids,
      entries: app.config.adminJids.map((jid) => ({
        jid,
        name: adminNames.get(jid) ?? null,
      })),
    },
    courses,
    groups: groupStatuses,
  };
}

async function resolveAdminNames(app, adminJids) {
  const names = new Map();
  const history = await app.messageHistoryStore?.read?.();
  for (const message of history?.messages ?? []) {
    const pushName = message.metadata?.pushName;
    if (!pushName) {
      continue;
    }
    for (const jid of adminJids) {
      if (sameJid(message.participantJid, jid) || sameJid(message.chatJid, jid)) {
        names.set(jid, pushName);
      }
    }
  }
  return names;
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
    main { display:grid; grid-template-columns:minmax(360px, 430px) minmax(0, 1fr); gap:18px; padding:18px 24px; width:100%; max-width:none; margin:0; align-items:start; }
    section { background:var(--panel); border:1px solid var(--line); border-radius:8px; min-width:0; }
    section h2 { font-size:13px; text-transform:uppercase; letter-spacing:.04em; color:var(--muted); margin:0; padding:12px 14px; border-bottom:1px solid var(--line); }
    .stack { display:grid; gap:16px; align-content:start; }
    .body { padding:14px; }
    .kv { display:grid; grid-template-columns: 120px 1fr; gap:6px 10px; }
    .kv dt { color:var(--muted); }
    .kv dd { margin:0; overflow-wrap:anywhere; }
    .pill { display:inline-flex; align-items:center; height:22px; padding:0 8px; border-radius:999px; font-size:12px; border:1px solid var(--line); background:#f9fafb; }
    .switch { display:inline-grid; grid-template-columns:18px auto; align-items:center; gap:6px; min-height:26px; border:1px solid var(--line); border-radius:999px; padding:2px 9px 2px 3px; background:#fff; color:var(--muted); font-size:12px; font-weight:700; cursor:pointer; white-space:nowrap; }
    .switch::before { content:""; width:18px; height:18px; border-radius:999px; background:#c6ccd6; box-shadow:inset 0 0 0 1px rgba(0,0,0,.08); }
    .switch.on { color:var(--ok); border-color:#b7e4cb; background:#effaf3; }
    .switch.on::before { background:var(--ok); }
    .switch.off { color:var(--bad); border-color:#f4b9b4; background:#fff3f2; }
    .switch:disabled { opacity:.55; cursor:wait; }
    .ok { color:var(--ok); border-color:#b7e4cb; background:#effaf3; }
    .bad { color:var(--bad); border-color:#f4b9b4; background:#fff3f2; }
    .warn { color:var(--warn); border-color:#ffd89a; background:#fff8e8; }
    table { width:100%; border-collapse:collapse; }
    .table-wrap { overflow-x:auto; }
    .groups-table { min-width:980px; table-layout:fixed; }
    .groups-table th:nth-child(1), .groups-table td:nth-child(1) { width:38%; }
    .groups-table th:nth-child(2), .groups-table td:nth-child(2) { width:34%; }
    .groups-table th:nth-child(3), .groups-table td:nth-child(3) { width:10%; }
    .groups-table th:nth-child(4), .groups-table td:nth-child(4) { width:9%; }
    .groups-table th:nth-child(5), .groups-table td:nth-child(5) { width:9%; }
    th, td { text-align:left; padding:9px 10px; border-bottom:1px solid var(--line); vertical-align:top; }
    th { font-size:12px; color:var(--muted); font-weight:600; background:#fbfcfd; }
    code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    pre { white-space:pre-wrap; word-break:break-word; margin:0; padding:14px; max-height:520px; overflow:auto; background:#111827; color:#dbeafe; border-radius:0 0 8px 8px; font-size:12px; }
    textarea { width:100%; min-height:96px; resize:vertical; border:1px solid var(--line); border-radius:6px; padding:10px; font:inherit; }
    input[type=text], select { width:100%; border:1px solid var(--line); border-radius:6px; padding:7px 8px; font:inherit; background:white; }
    button { border:1px solid #0d58b7; background:var(--accent); color:white; border-radius:6px; padding:8px 12px; font-weight:600; cursor:pointer; }
    button.compact { padding:6px 9px; }
    button.secondary { background:white; color:var(--text); border-color:var(--line); }
    .actions { display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-top:10px; }
    .reply { margin-top:12px; padding:12px; background:#f5f8ff; border:1px solid #d9e6ff; border-radius:6px; white-space:pre-wrap; }
    .row-muted { color:var(--muted); font-size:12px; }
    .chat-thread { display:grid; gap:10px; min-height:150px; max-height:360px; overflow:auto; padding:12px; border:1px solid var(--line); border-radius:6px; background:#fbfcfd; }
    .chat-empty { color:var(--muted); }
    .chat-message { max-width:82%; padding:10px 12px; border:1px solid var(--line); border-radius:8px; white-space:pre-wrap; overflow-wrap:anywhere; }
    .chat-message.user { justify-self:end; background:#eaf2ff; border-color:#cfe0ff; }
    .chat-message.assistant { justify-self:start; background:white; }
    .chat-message.system { justify-self:center; max-width:100%; padding:6px 9px; color:var(--muted); background:#f5f6f8; font-size:12px; }
    .chat-composer { display:grid; grid-template-columns:1fr auto; gap:8px; align-items:end; margin-top:10px; }
    .chat-composer textarea { min-height:76px; }
    .qr-box { display:grid; gap:10px; justify-items:start; }
    .qr-box img { width:220px; height:220px; border:1px solid var(--line); border-radius:6px; background:white; }
    .file-row { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:6px 0; border-bottom:1px solid var(--line); }
    .file-row:last-child { border-bottom:0; }
    input[type=file] { width:100%; border:1px dashed var(--line); border-radius:6px; padding:8px; background:#fbfcfd; }
    .topline { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
    @media (max-width: 1180px) { main { grid-template-columns:1fr; padding:14px; } header { align-items:flex-start; flex-direction:column; } }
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
        <h2>WhatsApp</h2>
        <div class="body">
          <div id="whatsappBox"></div>
          <div class="actions">
            <button class="secondary" id="waReconnectBtn">Reiniciar ligação</button>
            <button id="waResetBtn">Configurar / trocar WhatsApp</button>
          </div>
          <div id="waSessionState" class="row-muted" style="margin-top:8px"></div>
        </div>
      </section>
      <section>
        <h2>Admin</h2>
        <div class="body">
          <div id="adminBox"></div>
          <textarea id="adminInput" style="margin-top:10px; min-height:72px" placeholder="+351... ou jid@lid, um por linha"></textarea>
          <div class="actions">
            <button class="secondary" id="saveAdminBtn">Guardar admin</button>
            <span id="adminState" class="row-muted"></span>
          </div>
        </div>
      </section>
    </div>
    <div class="stack">
      <section>
        <h2>Grupos</h2>
        <div class="body table-wrap" style="padding:0"><table class="groups-table">
          <thead><tr><th>Nome usado nas mensagens</th><th>JID</th><th>Guardar</th><th>Autorizado</th><th>Ativo</th></tr></thead>
          <tbody id="groupsBody"></tbody>
        </table></div>
      </section>
      <section>
        <h2>Falar com Codex</h2>
        <div class="body">
          <div id="chatThread" class="chat-thread">
            <div class="chat-empty">Linha direta com o Codex para configurar envios, calendários, grupos e comportamento do Lume.</div>
          </div>
          <div class="actions">
            <input id="fileInput" type="file" multiple>
          </div>
          <div id="fileList" class="row-muted"></div>
          <div class="chat-composer">
            <textarea id="chatInput" placeholder="Escreve aqui diretamente ao Codex..."></textarea>
            <button id="sendBtn">Enviar</button>
          </div>
          <div id="chatState" class="row-muted" style="margin-top:8px"></div>
        </div>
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
    let attachedFiles = [];
    let chatMessages = [];
    let latestStatus = null;
    let latestLogs = [];
    let statusRefreshInFlight = false;
    let logRefreshInFlight = false;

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

    function renderChromeStatus(status) {
      switchButton(
        $('waState'),
        status.whatsapp.enabled,
        'WhatsApp',
        status.whatsapp.connected ? 'WhatsApp ligado e configurado como ativo' : 'WhatsApp configurado como desligado ou ainda sem ligação'
      );
      switchButton($('llmState'), status.assistant.llmEnabled, 'LLM', 'Liga/desliga respostas geradas pelo Codex');
    }

    function renderStatusBox(status) {
      $('statusBox').innerHTML = [
        ['Agora', status.now],
        ['Projeto', status.root],
        ['WhatsApp', status.whatsapp.enabled ? 'ativo' : 'desativado'],
        ['Estado WA', status.whatsapp.connection?.state || '-'],
        ['Self JIDs', status.whatsapp.selfJids.join('\\n') || '-'],
        ['Eventos log', String(status.whatsapp.logEventCount)],
        ['Ficheiro log', status.whatsapp.logFilePath || '-'],
        ['Tags', status.assistant.nameTags.join(', ')],
      ].map(([k, v]) => '<dt>' + escapeHtml(k) + '</dt><dd>' + escapeHtml(v) + '</dd>').join('');
    }

    function renderAdmin(status) {
      if (document.activeElement?.closest('#adminInput')) return;
      const adminEntries = status.admin.entries || status.admin.jids.map((jid) => ({ jid, name: null }));
      $('adminBox').innerHTML = adminEntries.map((entry) => '<div><code>' + escapeHtml(entry.jid) + '</code>'
        + (entry.name ? '<div class="row-muted">' + escapeHtml(entry.name) + '</div>' : '')
        + '</div>').join('') || '<span class="row-muted">Sem admin configurado</span>';
      $('adminInput').value = status.admin.jids.join('\\n');
    }

    function renderStatus(status, { groups = true, admin = true, statusBox = true, whatsapp = true, chrome = true } = {}) {
      latestStatus = status;
      if (chrome) renderChromeStatus(status);
      if (statusBox) renderStatusBox(status);
      if (whatsapp) renderWhatsAppSession(status.whatsapp);
      if (admin) renderAdmin(status);
      if (groups && !document.activeElement?.closest('#groupsBody')) {
        renderGroups(status.groups);
      }
    }

    function renderLogs(logs) {
      latestLogs = logs;
      $('activityLog').textContent = formatActivityLog(logs.entries);
    }

    function shouldSkipGroupRefresh() {
      return Boolean(document.activeElement?.closest('#groupsBody'));
    }

    function shouldSkipAdminRefresh() {
      return Boolean(document.activeElement?.closest('#adminInput'));
    }

    async function refreshStatus({ full = false } = {}) {
      if (statusRefreshInFlight) return;
      statusRefreshInFlight = true;
      try {
        const status = await json('/api/status');
        renderStatus(status, {
          groups: full || !shouldSkipGroupRefresh(),
          admin: full || !shouldSkipAdminRefresh(),
          statusBox: true,
          whatsapp: true,
          chrome: true,
        });
      } finally {
        statusRefreshInFlight = false;
      }
    }

    async function refreshLogs() {
      if (logRefreshInFlight) return;
      logRefreshInFlight = true;
      try {
        renderLogs(await json('/api/logs'));
      } finally {
        logRefreshInFlight = false;
      }
    }

    async function refresh({ full = false } = {}) {
      await Promise.all([refreshStatus({ full }), refreshLogs()]);
    }

    function renderGroups(groups) {
      $('groupsBody').innerHTML = groups.map((group) => '<tr>'
        + '<td><input type="text" data-group-name="' + escapeHtml(group.jid) + '" value="' + escapeHtml(group.name) + '" aria-label="Nome do grupo"></td>'
        + '<td><code>' + escapeHtml(group.jid) + '</code></td>'
        + '<td><button class="secondary compact" type="button" data-save-group="' + escapeHtml(group.jid) + '">Guardar</button></td>'
        + '<td><button class="switch ' + (group.authorized ? 'on' : 'off') + '" type="button" data-toggle="group-authorized" data-jid="' + escapeHtml(group.jid) + '" data-enabled="' + (group.authorized ? 'true' : 'false') + '" aria-pressed="' + (group.authorized ? 'true' : 'false') + '">' + (group.authorized ? 'Autorizado' : 'Bloqueado') + '</button></td>'
        + '<td><button class="switch ' + (group.enabled === false ? 'off' : 'on') + '" type="button" data-toggle="group-enabled" data-jid="' + escapeHtml(group.jid) + '" data-enabled="' + (group.enabled === false ? 'false' : 'true') + '" aria-pressed="' + (group.enabled === false ? 'false' : 'true') + '">' + (group.enabled === false ? 'Inativo' : 'Ativo') + '</button></td>'
        + '</tr>').join('');
    }

    function renderWhatsAppSession(whatsapp) {
      const connection = whatsapp.connection || {};
      const qr = connection.qrDataUrl
        ? '<div class="qr-box"><img src="' + escapeHtml(connection.qrDataUrl) + '" alt="QR WhatsApp"><div class="row-muted">Abre WhatsApp no telemóvel, vai a Dispositivos ligados e lê este QR.</div></div>'
        : '<div class="row-muted">Sem QR neste momento. Se queres trocar de conta, clica em “Configurar / trocar WhatsApp”.</div>';
      $('whatsappBox').innerHTML = [
        '<div><strong>Estado:</strong> ' + escapeHtml(connection.state || (whatsapp.enabled ? 'ativo' : 'desligado')) + '</div>',
        '<div><strong>Ligado como:</strong><br>' + escapeHtml(whatsapp.selfJids.join('\\n') || '-') + '</div>',
        connection.authDir ? '<div class="row-muted">Sessão: ' + escapeHtml(connection.authDir) + '</div>' : '',
        qr,
      ].filter(Boolean).join('');
    }

    async function toggle(target, enabled, jid, button) {
      if (button) button.disabled = true;
      try {
        const status = await json('/api/toggle', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ target, enabled, jid }),
        });
        renderStatus(status, { groups: true, admin: true, statusBox: true, whatsapp: true, chrome: true });
        await refreshLogs();
      } finally {
        if (button) button.disabled = false;
      }
    }

    async function saveAdmin() {
      const identifiers = $('adminInput').value.trim();
      if (!identifiers) return;
      $('adminState').textContent = 'A guardar...';
      try {
        const status = await json('/api/admin', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ identifiers }),
        });
        renderStatus(status, { groups: true, admin: true, statusBox: true, whatsapp: true, chrome: true });
        await refreshLogs();
        $('adminState').textContent = 'Guardado';
      } finally {
        setTimeout(() => { $('adminState').textContent = ''; }, 2000);
      }
    }

    async function updateWhatsAppSession(action) {
      $('waSessionState').textContent = action === 'reset-auth' ? 'A preparar nova autenticação...' : 'A reiniciar ligação...';
      try {
        const status = await json('/api/whatsapp-session', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action }),
        });
        renderStatus(status, { groups: true, admin: true, statusBox: true, whatsapp: true, chrome: true });
        await refreshLogs();
        $('waSessionState').textContent = action === 'reset-auth'
          ? 'Se aparecer QR, lê no WhatsApp para emparelhar.'
          : 'Ligação reiniciada.';
      } finally {
        setTimeout(() => { $('waSessionState').textContent = ''; }, 4000);
      }
    }

    async function saveGroup(jid, button) {
      const name = document.querySelector('[data-group-name="' + cssEscape(jid) + '"]')?.value.trim();
      if (!jid || !name) return;
      if (button) button.disabled = true;
      try {
        const status = await json('/api/group', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jid, name }),
        });
        renderStatus(status, { groups: true, admin: true, statusBox: true, whatsapp: true, chrome: true });
        await refreshLogs();
      } finally {
        if (button) button.disabled = false;
      }
    }

    async function sendChat() {
      const message = $('chatInput').value.trim();
      if (!message && attachedFiles.length === 0) return;
      const fileSummary = attachedFiles.length ? '\\n\\nFicheiros: ' + attachedFiles.map((file) => file.name).join(', ') : '';
      appendChatMessage('user', (message || 'Usa os ficheiros anexados.') + fileSummary);
      $('chatInput').value = '';
      $('chatState').textContent = 'A falar com Codex...';
      appendChatMessage('system', 'Pedido recebido. A preparar contexto e a chamar Codex...');
      try {
        const result = await json('/api/codex-chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ message, files: attachedFiles }),
        });
        appendChatMessage('assistant', result.reply);
        attachedFiles = [];
        $('fileInput').value = '';
        renderFiles();
      } finally {
        $('chatState').textContent = '';
      }
    }

    function appendChatMessage(role, text) {
      chatMessages.push({ role, text });
      if (chatMessages.length > 40) chatMessages = chatMessages.slice(-40);
      renderChatThread();
    }

    function renderChatThread() {
      $('chatThread').innerHTML = chatMessages.length
        ? chatMessages.map((message) => '<div class="chat-message ' + escapeHtml(message.role) + '">' + escapeHtml(message.text) + '</div>').join('')
        : '<div class="chat-empty">Linha direta com o Codex para configurar envios, calendários, grupos e comportamento do Lume.</div>';
      $('chatThread').scrollTop = $('chatThread').scrollHeight;
    }

    async function handleFiles() {
      const files = [...$('fileInput').files];
      $('chatState').textContent = files.length ? 'A ler ficheiros...' : '';
      try {
        attachedFiles = await Promise.all(files.slice(0, 10).map(readAttachedFile));
        renderFiles();
      } finally {
        $('chatState').textContent = '';
      }
    }

    function readAttachedFile(file) {
      return new Promise((resolve) => {
        if (file.size > 1000000) {
          resolve({ name: file.name, type: file.type, size: file.size, text: '(ficheiro maior que 1 MB; conteúdo não enviado)' });
          return;
        }
        const reader = new FileReader();
        reader.onload = () => resolve({ name: file.name, type: file.type, size: file.size, text: String(reader.result ?? '') });
        reader.onerror = () => resolve({ name: file.name, type: file.type, size: file.size, text: '(não foi possível ler este ficheiro)' });
        reader.readAsText(file);
      });
    }

    function renderFiles() {
      $('fileList').innerHTML = attachedFiles.map((file, index) => '<div class="file-row">'
        + '<span>' + escapeHtml(file.name) + ' · ' + Math.ceil(file.size / 1024) + ' KB</span>'
        + '<button class="secondary" type="button" data-remove-file="' + index + '">Remover</button>'
        + '</div>').join('');
    }

    function escapeHtml(value) {
      return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
    }

    function cssEscape(value) {
      return String(value ?? '').replace(/["\\\\]/g, '\\\\$&');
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
      const outbound = entries.find((entry) => entry.type === 'whatsapp.outbound' || entry.type === 'whatsapp.outbound_image');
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
        lines.push(outbound.type === 'whatsapp.outbound_image' ? 'Imagem enviada para WhatsApp:' : 'Enviada para WhatsApp:');
        lines.push(indent(outbound.text || '(sem texto)', 2));
        if (outbound.imagePath || outbound.imageUrl) {
          lines.push(indent(outbound.imagePath || outbound.imageUrl, 2));
        }
      }

      const other = entries.filter((entry) => ![
        'whatsapp.inbound',
        'assistant.decision',
        'llm.request',
        'llm.response',
        'llm.fallback',
        'assistant.reply_built',
        'whatsapp.outbound',
        'whatsapp.outbound_image',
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

    $('refreshBtn').addEventListener('click', () => refresh({ full: true }));
    $('waState').addEventListener('click', (event) => toggle('whatsapp', $('waState').dataset.enabled !== 'true', null, event.currentTarget));
    $('llmState').addEventListener('click', (event) => toggle('llm', $('llmState').dataset.enabled !== 'true', null, event.currentTarget));
    $('waReconnectBtn').addEventListener('click', () => updateWhatsAppSession('reconnect'));
    $('waResetBtn').addEventListener('click', () => {
      if (confirm('Isto vai desligar a sessão WhatsApp atual desta app e pedir um novo QR. Continuar?')) {
        updateWhatsAppSession('reset-auth');
      }
    });
    $('groupsBody').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-toggle]');
      if (button) {
        toggle(button.dataset.toggle, button.dataset.enabled !== 'true', button.dataset.jid, button);
        return;
      }
      const saveButton = event.target.closest('button[data-save-group]');
      if (saveButton) saveGroup(saveButton.dataset.saveGroup, saveButton);
    });
    $('groupsBody').addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      const input = event.target.closest('input[data-group-name]');
      if (!input) return;
      event.preventDefault();
      const button = $('groupsBody').querySelector('[data-save-group="' + cssEscape(input.dataset.groupName) + '"]');
      saveGroup(input.dataset.groupName, button);
    });
    $('logOrderBtn').addEventListener('click', () => {
      newestFirst = !newestFirst;
      $('logOrderBtn').textContent = newestFirst ? 'Mais recente em cima' : 'Mais antigo em cima';
      if (latestLogs.entries) {
        renderLogs(latestLogs);
      } else {
        refreshLogs();
      }
    });
    $('sendBtn').addEventListener('click', sendChat);
    $('saveAdminBtn').addEventListener('click', saveAdmin);
    $('fileInput').addEventListener('change', handleFiles);
    $('fileList').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-remove-file]');
      if (!button) return;
      attachedFiles.splice(Number(button.dataset.removeFile), 1);
      $('fileInput').value = '';
      renderFiles();
    });
    $('chatInput').addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) sendChat();
    });
    refresh({ full: true });
    setInterval(() => refreshStatus({ full: false }), 5000);
    setInterval(refreshLogs, 5000);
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
