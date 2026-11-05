import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize } from 'node:path';

import { readJson, writeJson, writeText } from '../storage/json-store.js';
import { normaliseAdminIdentifiers } from '../config/config.js';
import { renderPage } from './page.js';
import { buildStatus, buildWeeklyAgenda } from './status.js';
import { verifiedCodexModels, refreshCodexModels } from '../assistant/codex-llm.js';

const MAX_JSON_BODY_BYTES = 12 * 1024 * 1024;

export function startAdminUi(app, { logger = console } = {}) {
  const settings = app.config.settings.adminUi ?? {};
  if (settings.enabled === false) {
    return null;
  }

  const server = createServer((request, response) => {
    void handleRequest({ app, request, response }).catch((error) => {
      logger.error?.('[admin-ui] request failed', error);
      const status = error.code === 'body_too_large' ? 413 : 500;
      sendJson(response, status, { error: error.code ?? 'internal_error', message: error.message });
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

  if (request.method === 'POST' && !isTrustedJsonPost(request)) {
    sendJson(response, 403, { error: 'forbidden_origin_or_content_type' });
    return;
  }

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

  if (request.method === 'GET' && url.pathname === '/api/weekly-agenda') {
    const week = url.searchParams.get('week');
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(week ?? '') || !Number.isFinite(Date.parse(`${week}T12:00:00Z`))) {
      sendJson(response, 400, { error: 'invalid_week' });
      return;
    }
    const now = new Date(`${week}T12:00:00Z`);
    const agenda = await buildWeeklyAgenda(app, await app.groupStore.listGroups(), await app.courseStore.listCourses(), now);
    sendJson(response, 200, agenda);
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/logs') {
    sendJson(response, 200, {
      entries: app.activityLog?.list() ?? [],
    });
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/groups/sync') {
    if (typeof app.whatsappGateway.listParticipatingGroups !== 'function') {
      sendJson(response, 400, { error: 'unsupported_gateway' });
      return;
    }

    const discovered = await app.whatsappGateway.listParticipatingGroups();
    const knownJids = new Set((await app.groupStore.listGroups()).map((group) => group.jid));
    const added = [];
    for (const group of discovered) {
      if (knownJids.has(group.jid)) {
        continue;
      }
      added.push(await app.groupStore.addGroup({
        jid: group.jid,
        name: group.name,
        enabled: false,
      }));
    }
    app.activityLog?.append('groups.synced', {
      discoveredCount: discovered.length,
      added: added.map((group) => ({ jid: group.jid, name: group.name })),
    });
    sendJson(response, 200, { status: await buildStatus(app), added });
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/llm-models/refresh') {
    await refreshCodexModels(app.llm);
    sendJson(response, 200, await buildStatus(app));
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/llm-model') {
    const body = await readJsonBody(request);
    const model = typeof body.model === 'string' ? body.model.trim() : '';
    const models = await verifiedCodexModels(app.llm);
    const selectedModel = models.find((candidate) => candidate.id === model);
    if (!selectedModel) {
      sendJson(response, 400, { error: 'unknown_model', message: 'Modelo não validado para a conta usada pelo serviço.' });
      return;
    }
    const reasoningEffort = Object.hasOwn(body, 'reasoningEffort')
      ? body.reasoningEffort
      : (selectedModel.reasoningLevels?.includes(app.llm.reasoningEffort) ? app.llm.reasoningEffort : null);
    if (reasoningEffort !== null && !selectedModel.reasoningLevels?.includes(reasoningEffort)) {
      sendJson(response, 400, { error: 'unsupported_reasoning', message: 'Nível de raciocínio não suportado por este modelo.' });
      return;
    }
    await updateSettings(app, (settings) => {
      settings.assistant ??= {};
      settings.assistant.llm ??= {};
      settings.assistant.llm.model = model;
      settings.assistant.llm.reasoningEffort = reasoningEffort;
    });
    app.config.settings.assistant.llm.model = model;
    app.config.settings.assistant.llm.reasoningEffort = reasoningEffort;
    app.llm.model = model;
    app.llm.reasoningEffort = reasoningEffort;
    app.activityLog?.append('llm.model_changed', { model, reasoningEffort });
    sendJson(response, 200, await buildStatus(app));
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

  if (request.method === 'POST' && url.pathname === '/api/send-message') {
    const body = await readJsonBody(request);
    const chatJid = String(body.chatJid ?? '').trim();
    const text = String(body.text ?? '').trim();
    const state = app.whatsappGateway.getConnectionState?.().state;
    if (!chatJid || !text) {
      sendJson(response, 400, { error: 'invalid_message' });
      return;
    }
    if (state && state !== 'open' && state !== 'mock') {
      sendJson(response, 503, { error: 'whatsapp_not_ready', state });
      return;
    }

    const result = await app.whatsappGateway.sendText({
      chatJid,
      text,
      idempotencyKey: body.idempotencyKey ?? `admin-message:${Date.now()}:${chatJid}`,
    });
    sendJson(response, 200, { result });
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

function isTrustedJsonPost(request) {
  const contentType = String(request.headers['content-type'] ?? '').toLowerCase();
  if (!contentType.startsWith('application/json')) {
    return false;
  }

  const origin = request.headers.origin;
  if (!origin) {
    return true;
  }

  try {
    return new URL(origin).host === request.headers.host;
  } catch {
    return false;
  }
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
    response.writeHead(200, { 'content-type': PUBLIC_ASSET_TYPES.get(assetName), 'cache-control': assetName === 'admin.css' || assetName === 'admin.js' ? 'no-cache' : 'public, max-age=3600' });
    response.end(method === 'HEAD' ? undefined : content);
  } catch (error) {
    if (error.code === 'ENOENT') {
      sendJson(response, 404, { error: 'not_found' });
      return;
    }
    throw error;
  }
}

const PUBLIC_ASSET_TYPES = new Map([
  ['admin.css', 'text/css; charset=utf-8'],
  ['admin.js', 'text/javascript; charset=utf-8'],
  ['favicon.ico', 'image/x-icon'],
  ['favicon.png', 'image/png'],
  ['favicon-32.png', 'image/png'],
  ['favicon-64.png', 'image/png'],
  ['apple-touch-icon.png', 'image/png'],
]);

async function readJsonBody(request) {
  const contentLength = Number(request.headers['content-length'] ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_JSON_BODY_BYTES) {
    const error = new Error(`Request body exceeds ${MAX_JSON_BODY_BYTES} bytes`);
    error.code = 'body_too_large';
    throw error;
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_JSON_BODY_BYTES) {
      const error = new Error(`Request body exceeds ${MAX_JSON_BODY_BYTES} bytes`);
      error.code = 'body_too_large';
      throw error;
    }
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
