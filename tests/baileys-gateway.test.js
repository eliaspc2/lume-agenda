import test from 'node:test';
import assert from 'node:assert/strict';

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

function silentLogger() {
  return {
    info() {},
    warn() {},
    error() {},
  };
}
