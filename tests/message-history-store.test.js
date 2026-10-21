import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MessageHistoryStore } from '../src/assistant/message-history-store.js';
import { resolvePaths } from '../src/config/paths.js';

test('message history includes older messages, both directions and only the requested chat', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-history-'));
  try {
    const store = new MessageHistoryStore({
      paths: resolvePaths(root),
      settings: { maxContextMessages: 50 },
    });
    await store.record({ direction: 'inbound', chatJid: 'chat', text: 'antiga', timestamp: '2026-05-16T10:00:00.000Z' });
    await store.record({ direction: 'inbound', chatJid: 'chat', text: 'recente 1', timestamp: '2026-05-17T20:00:00.000Z' });
    await store.record({ direction: 'outbound', chatJid: 'chat', text: 'recente 2', timestamp: '2026-05-18T04:00:00.000Z' });

    await store.record({ direction: 'inbound', chatJid: 'other', text: 'outro grupo', timestamp: '2026-05-18T04:01:00.000Z' });
    const context = await store.contextForChat('chat');

    assert.match(context, /antiga/u);
    assert.match(context, /recente 1/u);
    assert.match(context, /Lume: recente 2/u);
    assert.doesNotMatch(context, /outro grupo/u);
    assert.equal(context.split('\n').length, 3);
    assert.equal(await store.contextForChat('empty'), '');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('message history defaults to the latest 50 messages in chronological order', async () => {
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

    const context = await store.contextForChat('chat');

    assert.doesNotMatch(context, /msg 1\b/u);
    assert.doesNotMatch(context, /msg 10\b/u);
    assert.match(context.split('\n')[0], /msg 11$/u);
    assert.match(context.split('\n').at(-1), /msg 60$/u);
    assert.equal(context.split('\n').length, 50);
    store.maxContextMessages = 2;
    assert.equal((await store.contextForChat('chat')).split('\n').length, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
