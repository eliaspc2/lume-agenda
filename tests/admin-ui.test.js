import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { startAdminUi } from '../src/admin/web-ui.js';
import { buildStatus } from '../src/admin/status.js';
import { createApp } from '../src/runtime/app.js';
import { MockWhatsAppGateway } from '../src/whatsapp/mock-gateway.js';
import { modelAccessScope } from '../src/assistant/codex-llm.js';

test('admin UI serves status, activity log and direct Codex chat', async () => {
  const root = await createAdminUiFixture();
  const gateway = new MockWhatsAppGateway();
  gateway.participatingGroups = [
    { jid: '120363new@g.us', name: 'CET Ciencia Dados' },
  ];
  const app = await createApp({ rootPath: root, gateway, logger: silentLogger() });
  await app.start();
  await writeFile(join(root, 'data/runtime/codex-model-access.json'), JSON.stringify({
    scope: await modelAccessScope(app.llm.codexPath), checkedAt: new Date().toISOString(),
    models: [
      { id: 'fixture-model', name: 'Fixture', reasoningLevels: ['low', 'high'] },
      { id: 'fixture-alternative', name: 'Alternative', reasoningLevels: ['low'] },
    ],
  }));
  const weeklyStatus = await buildStatus(app, { now: new Date('2026-05-20T10:00:00.000Z') });
  assert.equal(weeklyStatus.weeklyAgenda.startDate, '2026-05-18');
  assert.equal(weeklyStatus.weeklyAgenda.endDate, '2026-05-24');
  assert.equal(weeklyStatus.weeklyAgenda.events[0].endsAt, '2026-05-20T12:00:00.000Z');
  assert.equal(weeklyStatus.weeklyAgenda.events[0].meetUrl, 'https://meet.google.com/test-room');
  assert.deepEqual(weeklyStatus.weeklyAgenda.events.map((event) => ({
    title: event.title,
    label: event.label,
    groupNames: event.groupNames,
  })), [{
    title: 'Sessão própria',
    label: 'Sessão própria',
    groupNames: ['Turma'],
  }]);
  await gateway.emitInbound({
    messageId: 'msg-1',
    chatJid: '120363@g.us',
    groupJid: '120363@g.us',
    participantJid: '351920000000@s.whatsapp.net',
    fromMe: false,
    text: 'lume status',
    timestamp: '2026-05-18T12:00:00.000Z',
  });
  await gateway.emitInbound({
    messageId: 'admin-name',
    chatJid: '351964947689@s.whatsapp.net',
    participantJid: '351964947689@s.whatsapp.net',
    fromMe: false,
    text: 'status',
    timestamp: '2026-05-18T12:01:00.000Z',
    pushName: 'André Elias',
  });

  const server = startAdminUi(app, { logger: silentLogger() });
  await onceListening(server);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const html = await (await fetch(`${baseUrl}/`)).text();
    assert.match(html, /Lume Agenda/u);
    assert.match(html, /Configurar \/ trocar WhatsApp/u);
    assert.match(html, /Falar com Codex/u);
    assert.match(html, /Agenda da semana/u);
    assert.match(html, /id="weeklyAgenda"/u);
    assert.match(html, /id="agendaPrevBtn"/u);
    assert.match(html, /id="agendaNextBtn"/u);
    assert.match(html, /id="agendaTodayBtn"/u);
    assert.match(html, /data-page="agenda"/u);
    assert.match(html, /data-page="groups"/u);
    assert.match(html, /data-page="chat"/u);
    assert.match(html, /data-page="system"/u);
    assert.match(html, /data-page="activity"/u);
    assert.match(html, /id="systemAlert"/u);
    assert.match(html, /\/assets\/favicon-64\.png/u);
    assert.match(html, /\/assets\/admin\.css/u);
    assert.match(html, /\/assets\/admin\.js/u);

    const icon = await fetch(`${baseUrl}/assets/favicon-64.png`);
    assert.equal(icon.headers.get('content-type'), 'image/png');
    assert.equal(icon.status, 200);
    assert.equal((await fetch(`${baseUrl}/assets/admin.css`)).headers.get('content-type'), 'text/css; charset=utf-8');
    assert.equal((await fetch(`${baseUrl}/assets/admin.js`)).headers.get('content-type'), 'text/javascript; charset=utf-8');

    const status = await (await fetch(`${baseUrl}/api/status`)).json();
    assert.equal(status.admin.jids[0], '351964947689@s.whatsapp.net');
    assert.equal(status.admin.entries[0].name, 'André Elias');
    assert.equal(status.groups[0].name, 'Turma');
    assert.equal(status.groups[0].hasGroupCalendar, true);
    assert.equal(status.groups[0].groupCalendarEventCount, 1);
    assert.equal(status.groups[0].authorized, true);
    assert.equal(status.assistant.llmEnabled, false);
    assert.equal(status.assistant.model, 'fixture-model');
    assert.ok(status.assistant.models.some((model) => model.id === 'fixture-model'));
    assert.match(html, /id="llmModel"/u);
    const selectedModel = status.assistant.models[1].id;
    const modelResponse = await fetch(`${baseUrl}/api/llm-model`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: selectedModel }),
    });
    assert.equal(modelResponse.status, 200);
    assert.equal((await modelResponse.json()).assistant.model, selectedModel);
    assert.equal(app.llm.model, selectedModel);
    assert.equal(JSON.parse(await readFile(join(root, 'config/settings.json'), 'utf8')).assistant.llm.model, selectedModel);
    assert.match(html, /id="llmReasoning"/u);
    const reasoningEffort = status.assistant.models[1].reasoningLevels?.[0] ?? null;
    const reasoningResponse = await fetch(`${baseUrl}/api/llm-model`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: selectedModel, reasoningEffort }),
    });
    assert.equal(reasoningResponse.status, 200);
    assert.equal((await reasoningResponse.json()).assistant.reasoningEffort, reasoningEffort);
    assert.equal(app.llm.reasoningEffort, reasoningEffort);
    assert.equal(JSON.parse(await readFile(join(root, 'config/settings.json'), 'utf8')).assistant.llm.reasoningEffort, reasoningEffort);
    const invalidEffort = await fetch(`${baseUrl}/api/llm-model`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: selectedModel, reasoningEffort: 'inventado' }),
    });
    assert.equal(invalidEffort.status, 400);
    assert.equal(app.llm.reasoningEffort, reasoningEffort);
    const invalidModel = await fetch(`${baseUrl}/api/llm-model`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: '--sandbox=danger-full-access' }),
    });
    assert.equal(invalidModel.status, 400);
    assert.equal(app.llm.model, selectedModel);
    assert.equal(status.whatsapp.connection.state, 'open');
    assert.match(status.weeklyAgenda.startDate, /^\d{4}-\d{2}-\d{2}$/u);
    assert.match(status.weeklyAgenda.endDate, /^\d{4}-\d{2}-\d{2}$/u);

    const selectedWeek = await (await fetch(`${baseUrl}/api/weekly-agenda?week=2026-05-20`)).json();
    assert.equal(selectedWeek.startDate, '2026-05-18');
    assert.equal(selectedWeek.endDate, '2026-05-24');
    assert.deepEqual(selectedWeek.events.map((event) => event.title), ['Sessão própria']);
    const followingWeek = await (await fetch(`${baseUrl}/api/weekly-agenda?week=2026-05-27`)).json();
    assert.equal(followingWeek.startDate, '2026-05-25');
    assert.equal(followingWeek.events.length, 0);

    const syncResult = await (await fetch(`${baseUrl}/api/groups/sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })).json();
    assert.deepEqual(syncResult.added.map(({ jid, name, enabled }) => ({ jid, name, enabled })), [
      { jid: '120363new@g.us', name: 'CET Ciencia Dados', enabled: false },
    ]);
    assert.equal(syncResult.status.groups.find((group) => group.jid === '120363new@g.us').authorized, false);
    assert.equal(JSON.parse(await readFile(join(root, 'data', 'groups', '120363new@g.us', 'calendar.json'), 'utf8')).events.length, 0);

    const directMessage = await (await fetch(`${baseUrl}/api/send-message`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chatJid: '120363@g.us', text: 'Aviso técnico' }),
    })).json();
    assert.equal(directMessage.result.chatJid, '120363@g.us');
    assert.equal(gateway.sent.at(-1).text, 'Aviso técnico');

    const logs = await (await fetch(`${baseUrl}/api/logs`)).json();
    assert.equal(logs.entries.some((entry) => entry.type === 'whatsapp.inbound' && entry.text === 'lume status'), true);
    assert.equal(logs.entries.some((entry) => entry.type === 'assistant.decision' && entry.allowed === true), true);

    const crossOriginPost = await fetch(`${baseUrl}/api/toggle`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain', origin: 'https://evil.example' },
      body: JSON.stringify({ target: 'llm', enabled: true }),
    });
    assert.equal(crossOriginPost.status, 403);

    const oversizedRequest = await fetch(`${baseUrl}/api/codex-chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'x'.repeat(12 * 1024 * 1024) }),
    });
    assert.equal(oversizedRequest.status, 413);

    const disabledCodex = await fetch(`${baseUrl}/api/codex-chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'olá' }),
    });
    assert.equal(disabledCodex.status, 409);

    let directPrompt = '';
    app.llm = {
      ...app.llm,
      enabled: true,
      sandbox: 'read-only',
      async generate(prompt) {
        directPrompt = prompt;
        return 'resposta direta';
      },
    };
    const directCodex = await (await fetch(`${baseUrl}/api/codex-chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        message: 'resume isto',
        files: [{ name: 'nota.txt', type: 'text/plain', size: 12, text: 'conteudo' }],
      }),
    })).json();
    assert.equal(directCodex.reply, 'resposta direta');
    assert.match(directPrompt, /Pedido do admin:\nresume isto/u);
    assert.match(directPrompt, /Ficheiro 1: nota\.txt/u);
    assert.match(directPrompt, /conteudo/u);

    const adminUpdate = await (await fetch(`${baseUrl}/api/admin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifiers: '+351910000000\n176076613492773@lid' }),
    })).json();
    assert.deepEqual(adminUpdate.admin.jids, ['351910000000@s.whatsapp.net', '176076613492773@lid']);
    assert.equal((await readFile(join(root, 'config', 'admin-phone.txt'), 'utf8')).trim(), '+351910000000\n176076613492773@lid');

    const groupUpdate = await (await fetch(`${baseUrl}/api/group`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jid: '120363@g.us', name: 'Turma Nova', courseId: 'EFA' }),
    })).json();
    assert.equal(groupUpdate.groups.find((group) => group.jid === '120363@g.us').name, 'Turma Nova');
    assert.equal(groupUpdate.groups.find((group) => group.jid === '120363@g.us').courseId, null);
    assert.equal(
      JSON.parse(await readFile(join(root, 'data', 'groups', 'groups.json'), 'utf8'))
        .groups.find((group) => group.jid === '120363@g.us').courseId,
      null,
    );

    const llmToggle = await (await fetch(`${baseUrl}/api/toggle`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target: 'llm', enabled: true }),
    })).json();
    assert.equal(llmToggle.assistant.llmEnabled, true);
    assert.equal(JSON.parse(await readFile(join(root, 'config', 'settings.json'), 'utf8')).assistant.llm.enabled, true);

    const whatsAppToggle = await (await fetch(`${baseUrl}/api/toggle`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target: 'whatsapp', enabled: true }),
    })).json();
    assert.equal(whatsAppToggle.whatsapp.enabled, true);
    assert.equal(JSON.parse(await readFile(join(root, 'config', 'settings.json'), 'utf8')).whatsapp.enabled, true);

    const waReset = await (await fetch(`${baseUrl}/api/whatsapp-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'reset-auth' }),
    })).json();
    assert.equal(waReset.whatsapp.enabled, true);
    assert.equal(waReset.whatsapp.connection.state, 'qr');
    assert.equal(waReset.whatsapp.connection.qrDataUrl, 'data:image/png;base64,mock');

    const authToggle = await (await fetch(`${baseUrl}/api/toggle`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target: 'group-authorized', jid: '120363@g.us', enabled: false }),
    })).json();
    assert.equal(authToggle.groups.find((group) => group.jid === '120363@g.us').authorized, false);
    assert.deepEqual(JSON.parse(await readFile(join(root, 'config', 'settings.json'), 'utf8')).assistant.authorizedGroupJids, ['999@g.us']);

    const activeToggle = await (await fetch(`${baseUrl}/api/toggle`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target: 'group-enabled', jid: '120363@g.us', enabled: false }),
    })).json();
    assert.equal(activeToggle.groups.find((group) => group.jid === '120363@g.us').enabled, false);
    assert.equal(
      JSON.parse(await readFile(join(root, 'data', 'groups', 'groups.json'), 'utf8'))
        .groups.find((group) => group.jid === '120363@g.us').enabled,
      false,
    );
  } finally {
    await closeServer(server);
  }
});

async function createAdminUiFixture() {
  const root = await mkdtemp(join(tmpdir(), 'lume-admin-ui-'));
  await mkdir(join(root, 'config'), { recursive: true });
  await mkdir(join(root, 'data', 'groups', '120363@g.us'), { recursive: true });
  await mkdir(join(root, 'data', 'courses'), { recursive: true });
  await mkdir(join(root, 'public'), { recursive: true });
  for (const asset of ['favicon-64.png', 'admin.css', 'admin.js']) {
    await copyFile(join(process.cwd(), 'public', asset), join(root, 'public', asset));
  }

  await writeFile(join(root, 'config', 'admin-phone.txt'), '+351964947689\n');
  await writeFile(join(root, 'config', 'settings.json'), JSON.stringify({
    whatsapp: { enabled: false, authDir: 'data/runtime/whatsapp-auth' },
    adminUi: { enabled: true, host: '127.0.0.1', port: 0 },
    assistant: {
      nameTags: ['lume'],
      authorizedGroupJids: ['120363@g.us', '999@g.us'],
      maxGroupEvents: 5,
      llm: { enabled: false, model: 'fixture-model' },
      messageHistory: {
        contextHours: 24,
        minFallbackMessages: 50,
        maxStoredMessages: 1000,
      },
    },
  }));
  await writeFile(join(root, 'data', 'groups', 'groups.json'), JSON.stringify({
    schemaVersion: 1,
    groups: [{ jid: '120363@g.us', name: 'Turma', enabled: true, courseId: null }],
  }));
  await writeFile(join(root, 'data', 'groups', '120363@g.us', 'calendar.json'), JSON.stringify({
    schemaVersion: 1,
    events: [{
      eventId: 'evt-own',
      groupJid: '120363@g.us',
      courseId: null,
      title: 'Sessão própria',
      startsAt: '2026-05-20T10:00:00.000Z',
      metadata: { durationMinutes: 120, meetUrl: 'https://meet.google.com/test-room' },
      status: 'active',
      alerts: [],
    }],
  }));
  await writeFile(join(root, 'data', 'courses', 'courses.json'), JSON.stringify({
    schemaVersion: 1,
    courses: [{ courseId: 'EFA', name: 'Curso EFA', enabled: true }],
  }));
  await writeFile(join(root, 'data', 'courses', 'course-units.json'), JSON.stringify({ schemaVersion: 1, courses: {} }));

  return root;
}

function onceListening(server) {
  if (server.listening) {
    return Promise.resolve();
  }
  return new Promise((resolve) => server.once('listening', resolve));
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

function silentLogger() {
  return {
    info() {},
    warn() {},
    error() {},
  };
}
