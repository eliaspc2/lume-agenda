import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp } from '../src/runtime/app.js';
import { MockWhatsAppGateway } from '../src/whatsapp/mock-gateway.js';

test('app shows typing presence while building an accepted reply', async () => {
  const root = await createRuntimeFixture();
  const gateway = new MockWhatsAppGateway();
  const app = await createApp({
    rootPath: root,
    gateway,
    logger: silentLogger(),
    presenceOfflineDelayMsProvider: () => 0,
    sleep: async () => {},
  });
  const key = { id: 'msg-1', remoteJid: '351964947689@s.whatsapp.net', fromMe: false };

  await app.start();
  await gateway.emitInbound({
    messageId: 'msg-1',
    key,
    chatJid: '351964947689@s.whatsapp.net',
    participantJid: '351964947689@s.whatsapp.net',
    fromMe: false,
    text: 'status',
    timestamp: '2026-05-18T12:00:00.000Z',
  });

  assert.deepEqual(gateway.presence, [
    { chatJid: null, type: 'available' },
    { chatJid: '351964947689@s.whatsapp.net', type: 'composing' },
    { chatJid: '351964947689@s.whatsapp.net', type: 'paused' },
    { chatJid: null, type: 'unavailable' },
  ]);
  assert.deepEqual(gateway.read, [key]);
  assert.equal(gateway.sent.length, 1);
  assert.equal(app.activityLog.list().some((entry) => entry.type === 'whatsapp.inbound' && entry.text === 'status'), true);
  assert.equal(app.activityLog.list().some((entry) => entry.type === 'assistant.decision' && entry.allowed === true), true);
  assert.equal(app.activityLog.list().some((entry) => entry.type === 'whatsapp.read' && entry.hasKey === true), true);
  assert.equal(app.activityLog.list().some((entry) => entry.type === 'whatsapp.outbound'), true);

  await app.activityLog.writeQueue;
  const persistedLog = await readFile(join(root, 'data', 'runtime', 'activity.log'), 'utf8');
  assert.match(persistedLog, /"type":"runtime\.start"/u);
  assert.match(persistedLog, /"type":"whatsapp\.inbound"/u);
  assert.match(persistedLog, /"text":"status"/u);
});

test('app logs ignored private messages from non-admin senders', async () => {
  const root = await createRuntimeFixture();
  const gateway = new MockWhatsAppGateway();
  const app = await createApp({ rootPath: root, gateway, logger: silentLogger() });

  await app.start();
  await gateway.emitInbound({
    messageId: 'msg-ignored',
    chatJid: '351920000000@s.whatsapp.net',
    participantJid: '351920000000@s.whatsapp.net',
    fromMe: false,
    text: 'olá lume',
    timestamp: '2026-05-18T12:00:00.000Z',
  });

  assert.equal(gateway.sent.length, 0);
  assert.equal(gateway.presence.length, 0);
  assert.equal(app.activityLog.list().some((entry) => entry.type === 'whatsapp.inbound' && entry.text === 'olá lume'), true);
  assert.equal(app.activityLog.list().some((entry) => (
    entry.type === 'assistant.decision'
    && entry.allowed === false
    && entry.reason === 'private_not_admin'
  )), true);
});

test('app processes an inbound WhatsApp message only once', async () => {
  const root = await createRuntimeFixture();
  const gateway = new MockWhatsAppGateway();
  const app = await createApp({
    rootPath: root,
    gateway,
    logger: silentLogger(),
    presenceOfflineDelayMsProvider: () => 0,
    sleep: async () => {},
  });
  const message = {
    messageId: 'msg-duplicate',
    key: { id: 'msg-duplicate', remoteJid: '351964947689@s.whatsapp.net', fromMe: false },
    chatJid: '351964947689@s.whatsapp.net',
    participantJid: '351964947689@s.whatsapp.net',
    fromMe: false,
    text: 'status',
    timestamp: '2026-05-18T12:00:00.000Z',
  };

  await app.start();
  await Promise.all([gateway.emitInbound(message), gateway.emitInbound(message)]);

  assert.equal(gateway.sent.length, 1);
  assert.equal(app.activityLog.list().some((entry) => entry.type === 'whatsapp.inbound_duplicate'), true);
});

test('authorized group messages are read with online/offline presence even when ignored', async () => {
  const root = await createRuntimeFixture();
  const gateway = new MockWhatsAppGateway();
  const app = await createApp({
    rootPath: root,
    gateway,
    logger: silentLogger(),
    presenceOfflineDelayMsProvider: () => 0,
    sleep: async () => {},
  });
  const key = { id: 'msg-group-passive', remoteJid: '120363@g.us', participant: '351920000000@s.whatsapp.net', fromMe: false };

  await app.start();
  await gateway.emitInbound({
    messageId: 'msg-group-passive',
    key,
    chatJid: '120363@g.us',
    groupJid: '120363@g.us',
    participantJid: '351920000000@s.whatsapp.net',
    fromMe: false,
    text: 'alguém tem o link da aula?',
    timestamp: '2026-05-18T12:00:00.000Z',
  });

  assert.deepEqual(gateway.presence, [
    { chatJid: null, type: 'available' },
    { chatJid: null, type: 'unavailable' },
  ]);
  assert.deepEqual(gateway.read, [key]);
  assert.equal(gateway.sent.length, 0);
  assert.equal(app.activityLog.list().some((entry) => (
    entry.type === 'assistant.decision'
    && entry.allowed === false
    && entry.reason === 'group_requires_tag_or_reply'
  )), true);
  assert.equal(app.activityLog.list().some((entry) => entry.type === 'whatsapp.read' && entry.hasKey === true), true);
});

test('group edit requests are sent to admin for approval by WhatsApp', async () => {
  const root = await createRuntimeFixture();
  const gateway = new MockWhatsAppGateway();
  const app = await createApp({
    rootPath: root,
    gateway,
    logger: silentLogger(),
    presenceOfflineDelayMsProvider: () => 0,
    sleep: async () => {},
  });

  await app.start();
  await gateway.emitInbound({
    messageId: 'msg-edit-1',
    chatJid: '120363@g.us',
    groupJid: '120363@g.us',
    participantJid: '351920000000@s.whatsapp.net',
    pushName: 'José',
    fromMe: false,
    text: '@lume muda a aula de amanhã para as 21h',
    timestamp: '2026-05-19T12:00:00.000Z',
  });

  const adminNotification = gateway.sent.find((message) => message.chatJid === '351964947689@s.whatsapp.net');
  assert.match(adminNotification.text, /Pedido de edicao vindo de grupo/u);
  assert.match(adminNotification.text, /Grupo: Turma/u);
  assert.match(adminNotification.text, /Para aprovar, responde: aprovar [a-z0-9]{8}/u);

  const groupReply = gateway.sent.find((message) => message.chatJid === '120363@g.us');
  assert.match(groupReply.text, /precisa da aprovacao do mestre André Elias/u);

  const requestId = adminNotification.text.match(/aprovar ([a-z0-9]{8})/u)[1];
  await gateway.emitInbound({
    messageId: 'msg-approve-1',
    chatJid: '351964947689@s.whatsapp.net',
    participantJid: '351964947689@s.whatsapp.net',
    fromMe: false,
    text: `aprovar ${requestId}`,
    timestamp: '2026-05-19T12:01:00.000Z',
  });

  const store = await app.approvalRequestStore.read();
  assert.equal(store.requests[0].requestId, requestId);
  assert.equal(store.requests[0].status, 'approved');
  assert.equal(gateway.sent.some((message) => (
    message.chatJid === '120363@g.us'
    && message.text.includes(`Pedido ${requestId} aprovado pelo mestre André Elias`)
  )), true);
  assert.equal(gateway.sent.some((message) => (
    message.chatJid === '351964947689@s.whatsapp.net'
    && message.text.includes(`Aprovado: ${requestId}`)
  )), true);
});

async function createRuntimeFixture() {
  const root = await mkdtemp(join(tmpdir(), 'lume-runtime-'));
  await mkdir(join(root, 'config'), { recursive: true });
  await mkdir(join(root, 'data', 'groups'), { recursive: true });
  await mkdir(join(root, 'data', 'courses'), { recursive: true });

  await writeFile(join(root, 'config', 'admin-phone.txt'), '+351964947689\n');
  await writeFile(join(root, 'config', 'settings.json'), JSON.stringify({
    whatsapp: { enabled: false, authDir: 'data/runtime/whatsapp-auth' },
    scheduler: { intervalMs: 60_000, maxAlertLatenessMinutes: 180 },
    assistant: {
      nameTags: ['@lume'],
      authorizedGroupJids: ['120363@g.us'],
      maxGroupEvents: 5,
      llm: { enabled: false },
      messageHistory: {
        contextHours: 24,
        minFallbackMessages: 25,
        maxStoredMessages: 1000,
      },
      relationshipMemory: {
        enabled: false,
        batchSize: 100,
      },
    },
  }));
  await mkdir(join(root, 'data', 'groups', '120363@g.us'), { recursive: true });
  await writeFile(join(root, 'data', 'groups', 'groups.json'), JSON.stringify({
    schemaVersion: 1,
    groups: [{ jid: '120363@g.us', name: 'Turma', enabled: true, courseId: null }],
  }));
  await writeFile(join(root, 'data', 'groups', '120363@g.us', 'calendar.json'), JSON.stringify({ schemaVersion: 1, events: [] }));
  await writeFile(join(root, 'data', 'courses', 'courses.json'), JSON.stringify({ schemaVersion: 1, courses: [] }));
  await writeFile(join(root, 'data', 'courses', 'course-units.json'), JSON.stringify({ schemaVersion: 1, courses: {} }));

  return root;
}

function silentLogger() {
  return {
    info() {},
    warn() {},
    error() {},
  };
}
