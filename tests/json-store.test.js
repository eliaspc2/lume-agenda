import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MessageHistoryStore } from '../src/assistant/message-history-store.js';
import { CalendarStore } from '../src/calendar/calendar-store.js';
import { resolvePaths } from '../src/config/paths.js';
import { readJson, updateJson } from '../src/storage/json-store.js';

test('JSON updates on one file are serialized without losing concurrent changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-json-store-'));
  try {
    const filePath = join(root, 'state.json');
    await Promise.all(Array.from({ length: 20 }, (_, index) => updateJson(filePath, { values: [] }, (state) => {
      state.values.push(index);
      return state;
    })));

    const state = await readJson(filePath, { values: [] });
    assert.equal(state.values.length, 20);
    assert.deepEqual([...state.values].sort((left, right) => left - right), Array.from({ length: 20 }, (_, index) => index));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('message history and group calendars retain concurrent writes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-json-concurrency-'));
  try {
    const paths = resolvePaths(root);
    const history = new MessageHistoryStore({ paths, settings: { maxStoredMessages: 100 } });
    await Promise.all(Array.from({ length: 20 }, (_, index) => history.record({
      direction: 'inbound',
      chatJid: 'chat@g.us',
      messageId: `message-${index}`,
      text: `mensagem ${index}`,
      timestamp: `2026-07-12T12:${String(index).padStart(2, '0')}:00.000Z`,
    })));
    assert.equal((await history.read()).messages.length, 20);

    await mkdir(join(root, 'data', 'groups', 'chat@g.us'), { recursive: true });
    await writeFile(join(root, 'data', 'groups', 'chat@g.us', 'calendar.json'), JSON.stringify({ schemaVersion: 1, events: [] }));
    const calendars = new CalendarStore(paths);
    await Promise.all(Array.from({ length: 10 }, (_, index) => calendars.addEvent({
      groupJid: 'chat@g.us',
      title: `Evento ${index}`,
      startsAt: `2026-08-${String(index + 1).padStart(2, '0')}T10:00:00Z`,
      alerts: '30m',
    })));
    assert.equal((await calendars.readCalendar('chat@g.us')).events.length, 10);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
