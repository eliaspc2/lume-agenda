import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MessageHistoryStore } from '../src/assistant/message-history-store.js';
import { resolvePaths } from '../src/config/paths.js';

test('message history returns all messages from last 24 configured hours', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-history-'));
  try {
    const store = new MessageHistoryStore({
      paths: resolvePaths(root),
      settings: { contextHours: 24, minFallbackMessages: 25 },
    });
    await store.record({ direction: 'inbound', chatJid: 'chat', text: 'antiga', timestamp: '2026-05-16T10:00:00.000Z' });
    await store.record({ direction: 'inbound', chatJid: 'chat', text: 'recente 1', timestamp: '2026-05-17T20:00:00.000Z' });
    await store.record({ direction: 'outbound', chatJid: 'chat', text: 'recente 2', timestamp: '2026-05-18T04:00:00.000Z' });

    const context = await store.contextForChat('chat', new Date('2026-05-18T05:00:00.000Z'));

    assert.doesNotMatch(context, /antiga/u);
    assert.match(context, /recente 1/u);
    assert.match(context, /recente 2/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('message history falls back to last 25 when recent window is empty', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-history-fallback-'));
  try {
    const store = new MessageHistoryStore({
      paths: resolvePaths(root),
      settings: { contextHours: 24, minFallbackMessages: 25 },
    });
    for (let index = 1; index <= 30; index += 1) {
      await store.record({
        direction: 'inbound',
        chatJid: 'chat',
        text: `msg ${index}`,
        timestamp: `2026-05-10T00:${String(index).padStart(2, '0')}:00.000Z`,
      });
    }

    const context = await store.contextForChat('chat', new Date('2026-05-18T05:00:00.000Z'));

    assert.doesNotMatch(context, /msg 1\b/u);
    assert.match(context, /msg 6\b/u);
    assert.match(context, /msg 30\b/u);
    assert.equal(context.split('\n').length, 25);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
