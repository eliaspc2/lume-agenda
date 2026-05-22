import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { GroupStore } from '../src/calendar/group-store.js';
import { resolvePaths } from '../src/config/paths.js';

test('adding a group ensures it has its own calendar', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-group-store-'));
  try {
    const paths = resolvePaths(root);
    const store = new GroupStore(paths);
    await store.addGroup({
      jid: '120363new@g.us',
      name: 'Grupo Novo',
      courseId: 'CET',
    });

    const calendar = JSON.parse(await readFile(join(root, 'data', 'groups', '120363new@g.us', 'calendar.json'), 'utf8'));
    assert.deepEqual(calendar, { schemaVersion: 1, events: [] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
