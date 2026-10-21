import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MessageHistoryStore } from '../src/assistant/message-history-store.js';
import { resolvePaths } from '../src/config/paths.js';

test('message history includes only the last 24 hours, both directions and the requested chat', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-history-'));
  try {
    const store = new MessageHistoryStore({
      paths: resolvePaths(root),
      settings: { contextHours: 24, minFallbackMessages: 50 },
    });
    await store.record({ direction: 'inbound', chatJid: 'chat', text: 'antiga', timestamp: '2026-05-16T10:00:00.000Z' });
    await store.record({ direction: 'inbound', chatJid: 'chat', text: 'recente 1', timestamp: '2026-05-17T20:00:00.000Z' });
    await store.record({ direction: 'outbound', chatJid: 'chat', text: 'recente 2', timestamp: '2026-05-18T04:00:00.000Z' });

    await store.record({ direction: 'inbound', chatJid: 'other', text: 'outro grupo', timestamp: '2026-05-18T04:01:00.000Z' });
    const context = await store.contextForChat('chat', new Date('2026-05-18T05:00:00Z'));

    assert.doesNotMatch(context, /chat: antiga/u);
    assert.match(context, /Hoje é 18\/05\/2026, 06:00:00/u);
    assert.match(context, /Mensagem de 17\/05\/2026, 21:00:00/u);
    assert.match(context, /recente 1/u);
    assert.match(context, /Lume: recente 2/u);
    assert.doesNotMatch(context, /outro grupo/u);
    assert.match(context, /Hoje é 18\/05\/2026/u);
    assert.match(context, /Mensagem de 17\/05\/2026/u);
    assert.match(context, /Mensagem de 18\/05\/2026/u);
    assert.match(context, /Europe\/Lisbon/u);
    assert.equal(context.split('\n').length, 4);
    assert.equal(await store.contextForChat('empty'), '');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('message history falls back to 50 only when no messages exist in the last 24 hours', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-history-fallback-'));
  try {
    const store = new MessageHistoryStore({
      paths: resolvePaths(root),
    });
    for (let index = 1; index <= 60; index += 1) {
      await store.record({
        direction: 'inbound',
        chatJid: 'chat',
        text: `msg ${index}`,
        timestamp: new Date(Date.UTC(2026, 4, 10, 0, index)).toISOString(),
      });
    }

    const context = await store.contextForChat('chat', new Date('2026-05-18T05:00:00Z'));

    assert.doesNotMatch(context, /msg 1\b/u);
    assert.doesNotMatch(context, /msg 10\b/u);
    assert.match(context.split('\n')[2], /msg 11$/u);
    assert.match(context.split('\n').at(-1), /msg 60$/u);
    assert.equal(context.split('\n').length, 52);
    assert.match(context, /Histórico antigo/u);
    assert.match(context, /Hoje é 18\/05\/2026/u);
    const recent = await store.contextForChat('chat', new Date('2026-05-10T02:00:00Z'));
    assert.equal(recent.split('\n').length, 62);
    await store.record({ direction: 'outbound', chatJid: 'small', text: 'uma resposta', timestamp: '2026-05-01T00:00:00Z' });
    await store.record({ direction: 'inbound', chatJid: 'other', text: 'outro grupo', timestamp: '2026-05-18T04:00:00Z' });
    assert.equal((await store.contextForChat('small', new Date('2026-05-18T05:00:00Z'))).split('\n').length, 3);
    assert.doesNotMatch(await store.contextForChat('chat', new Date('2026-05-18T05:00:00Z')), /outro grupo/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
