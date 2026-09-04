import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { BaileysGateway } from '../src/whatsapp/baileys-gateway.js';

test('gateway can mark WhatsApp message keys as read', async () => {
  const calls = [];
  const gateway = new BaileysGateway({ authDir: '/tmp/lume-agenda-unused', logger: silentLogger() });
  const key = { id: 'msg-1', remoteJid: '351964947689@s.whatsapp.net', fromMe: false };

  gateway.socket = {
    async readMessages(keys) {
      calls.push(keys);
    },
  };

  await gateway.markRead(key);

  assert.deepEqual(calls, [[key]]);
});

test('gateway lists participating WhatsApp groups', async () => {
  const gateway = new BaileysGateway({ authDir: '/tmp/lume-agenda-unused', logger: silentLogger() });
  gateway.socket = {
    async groupFetchAllParticipating() {
      return {
        '120363001@g.us': { id: '120363001@g.us', subject: 'CET Ciencia Dados' },
      };
    },
  };

  assert.deepEqual(await gateway.listParticipatingGroups(), [
    { jid: '120363001@g.us', name: 'CET Ciencia Dados' },
  ]);
});

test('gateway ignores incomplete message keys when marking as read', async () => {
  const gateway = new BaileysGateway({ authDir: '/tmp/lume-agenda-unused', logger: silentLogger() });

  gateway.socket = {
    async readMessages() {
      throw new Error('should not be called');
    },
  };

  await gateway.markRead({ id: 'msg-1' });
  await gateway.markRead({ remoteJid: '351964947689@s.whatsapp.net' });
  await gateway.markRead(null);
});

test('gateway sends online, composing, paused and offline presence updates', async () => {
  const calls = [];
  const gateway = new BaileysGateway({ authDir: '/tmp/lume-agenda-unused', logger: silentLogger() });

  gateway.socket = {
    async sendPresenceUpdate(type, chatJid) {
      calls.push({ type, chatJid });
    },
  };

  await gateway.setOnline();
  await gateway.startTyping('351964947689@s.whatsapp.net');
  await gateway.stopTyping('351964947689@s.whatsapp.net');
  await gateway.setOffline();

  assert.deepEqual(calls, [
    { type: 'available', chatJid: undefined },
    { type: 'composing', chatJid: '351964947689@s.whatsapp.net' },
    { type: 'paused', chatJid: '351964947689@s.whatsapp.net' },
    { type: 'unavailable', chatJid: undefined },
  ]);
});

test('gateway ignores presence updates without a connected socket', async () => {
  const gateway = new BaileysGateway({ authDir: '/tmp/lume-agenda-unused', logger: silentLogger() });

  await gateway.setOnline();
  await gateway.startTyping('351964947689@s.whatsapp.net');
  await gateway.stopTyping('351964947689@s.whatsapp.net');
  await gateway.setOffline();
});

test('gateway sends local image with caption', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-image-'));
  try {
    const imagePath = join(root, 'alert.png');
    await writeFile(imagePath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const calls = [];
    const gateway = new BaileysGateway({ authDir: '/tmp/lume-agenda-unused', logger: silentLogger() });
    gateway.socket = {
      async sendMessage(chatJid, payload) {
        calls.push({ chatJid, payload });
        return { key: { id: 'img-1' } };
      },
    };

    const result = await gateway.sendImage({
      chatJid: '120363@g.us',
      imagePath,
      caption: 'Legenda',
    });

    assert.equal(result.messageId, 'img-1');
    assert.equal(calls[0].chatJid, '120363@g.us');
    assert.equal(calls[0].payload.caption, 'Legenda');
    assert.equal(calls[0].payload.mimetype, 'image/png');
    assert.ok(Buffer.isBuffer(calls[0].payload.image));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('gateway derives a stable WhatsApp message id from an idempotency key', async () => {
  const calls = [];
  const gateway = new BaileysGateway({ authDir: '/tmp/lume-agenda-unused', logger: silentLogger() });
  gateway.socket = {
    async sendMessage(_chatJid, _payload, options) {
      calls.push(options);
      return { key: { id: options.messageId } };
    },
  };

  const first = await gateway.sendText({ chatJid: '120363@g.us', text: 'Aviso', idempotencyKey: 'alert:group' });
  const second = await gateway.sendText({ chatJid: '120363@g.us', text: 'Aviso', idempotencyKey: 'alert:group' });

  assert.match(first.messageId, /^3EB0[A-F0-9]{36}$/u);
  assert.equal(first.messageId, second.messageId);
  assert.equal(calls[0].messageId, calls[1].messageId);
});

test('gateway watchdog forces a reconnect after a stalled connection', async () => {
  const warnings = [];
  const gateway = new BaileysGateway({
    authDir: '/tmp/lume-agenda-unused',
    logger: { ...silentLogger(), warn(message, details) { warnings.push({ message, details }); } },
    connectionStallTimeoutMs: 1,
    watchdogIntervalMs: 1,
  });
  let ended = false;
  gateway.started = true;
  gateway.connectionState = 'connecting';
  gateway.lastUpdatedAt = new Date(Date.now() - 100).toISOString();
  gateway.socket = { end() { ended = true; } };
  gateway.scheduleReconnect = () => {};

  gateway.startWatchdog();
  await new Promise((resolve) => setTimeout(resolve, 10));
  await gateway.stop();

  assert.equal(ended, true);
  assert.equal(warnings[0]?.message, '[whatsapp] connection stalled; forcing reconnect');
});

function silentLogger() {
  return {
    info() {},
    warn() {},
    error() {},
  };
}
