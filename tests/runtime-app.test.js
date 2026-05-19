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
  const app = await createApp({ rootPath: root, gateway, logger: silentLogger() });

  await app.start();
  await gateway.emitInbound({
    messageId: 'msg-1',
    chatJid: '351964947689@s.whatsapp.net',
    participantJid: '351964947689@s.whatsapp.net',
    fromMe: false,
    text: 'status',
    timestamp: '2026-05-18T12:00:00.000Z',
  });

  assert.deepEqual(gateway.presence, [
    { chatJid: '351964947689@s.whatsapp.net', type: 'composing' },
    { chatJid: '351964947689@s.whatsapp.net', type: 'paused' },
  ]);
  assert.equal(gateway.sent.length, 1);
  assert.equal(app.activityLog.list().some((entry) => entry.type === 'whatsapp.inbound' && entry.text === 'status'), true);
  assert.equal(app.activityLog.list().some((entry) => entry.type === 'assistant.decision' && entry.allowed === true), true);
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
      maxGroupEvents: 5,
      llm: { enabled: false },
      messageHistory: {
        contextHours: 24,
        minFallbackMessages: 25,
        maxStoredMessages: 1000,
      },
    },
  }));
  await writeFile(join(root, 'data', 'groups', 'groups.json'), JSON.stringify({ schemaVersion: 1, groups: [] }));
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
