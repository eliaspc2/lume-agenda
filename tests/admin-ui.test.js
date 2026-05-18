import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { startAdminUi } from '../src/admin/web-ui.js';
import { createApp } from '../src/runtime/app.js';
import { MockWhatsAppGateway } from '../src/whatsapp/mock-gateway.js';

test('admin UI serves status, activity log and admin chat', async () => {
  const root = await createAdminUiFixture();
  const gateway = new MockWhatsAppGateway();
  const app = await createApp({ rootPath: root, gateway, logger: silentLogger() });
  await app.start();
  await gateway.emitInbound({
    messageId: 'msg-1',
    chatJid: '120363@g.us',
    groupJid: '120363@g.us',
    participantJid: '351920000000@s.whatsapp.net',
    fromMe: false,
    text: 'lume status',
    timestamp: '2026-05-18T12:00:00.000Z',
  });

  const server = startAdminUi(app, { logger: silentLogger() });
  await onceListening(server);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const html = await (await fetch(`${baseUrl}/`)).text();
    assert.match(html, /Lume Agenda/u);
    assert.match(html, /\/assets\/favicon-64\.png/u);

    const icon = await fetch(`${baseUrl}/assets/favicon-64.png`);
    assert.equal(icon.headers.get('content-type'), 'image/png');
    assert.equal(icon.status, 200);

    const status = await (await fetch(`${baseUrl}/api/status`)).json();
    assert.equal(status.admin.jids[0], '351964947689@s.whatsapp.net');
    assert.equal(status.groups[0].name, 'Turma');
    assert.equal(status.groups[0].authorized, true);

    const logs = await (await fetch(`${baseUrl}/api/logs`)).json();
    assert.equal(logs.entries.some((entry) => entry.type === 'whatsapp.inbound' && entry.text === 'lume status'), true);
    assert.equal(logs.entries.some((entry) => entry.type === 'assistant.decision' && entry.allowed === true), true);

    const chat = await (await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'status' }),
    })).json();
    assert.match(chat.reply, /Lume Agenda ativo/u);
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
  await copyFile(join(process.cwd(), 'public', 'favicon-64.png'), join(root, 'public', 'favicon-64.png'));

  await writeFile(join(root, 'config', 'admin-phone.txt'), '+351964947689\n');
  await writeFile(join(root, 'config', 'settings.json'), JSON.stringify({
    whatsapp: { enabled: false, authDir: 'data/runtime/whatsapp-auth' },
    adminUi: { enabled: true, host: '127.0.0.1', port: 0 },
    assistant: {
      nameTags: ['lume'],
      authorizedGroupJids: ['120363@g.us'],
      maxGroupEvents: 5,
      llm: { enabled: false },
      messageHistory: {
        contextHours: 24,
        minFallbackMessages: 25,
        maxStoredMessages: 1000,
      },
    },
  }));
  await writeFile(join(root, 'data', 'groups', 'groups.json'), JSON.stringify({
    schemaVersion: 1,
    groups: [{ jid: '120363@g.us', name: 'Turma', enabled: true, courseId: null }],
  }));
  await writeFile(join(root, 'data', 'groups', '120363@g.us', 'calendar.json'), JSON.stringify({ schemaVersion: 1, events: [] }));
  await writeFile(join(root, 'data', 'courses', 'courses.json'), JSON.stringify({ schemaVersion: 1, courses: [] }));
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
