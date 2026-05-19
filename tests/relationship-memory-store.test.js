import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RelationshipMemoryStore } from '../src/assistant/relationship-memory-store.js';

test('relationship memory stays off unless enabled by flag', async () => {
  const store = new RelationshipMemoryStore({
    paths: await createPaths(),
    settings: { enabled: false, batchSize: 1 },
  });

  const result = await store.observeGroupMessage({
    groupJid: '120363@g.us',
    participantJid: '351920000000@s.whatsapp.net',
    pushName: 'Jose',
    text: 'prefiro aulas depois das 20h',
    timestamp: '2026-05-19T12:00:00.000Z',
  });

  assert.equal(result, null);
  assert.equal(await store.contextForParticipant('351920000000@s.whatsapp.net'), '');
});

test('relationship memory stores only safe practical notes and batches group messages', async () => {
  const store = new RelationshipMemoryStore({
    paths: await createPaths(),
    settings: { enabled: true, batchSize: 2 },
    nowProvider: () => new Date('2026-05-19T12:00:00.000Z'),
  });

  await store.observeGroupMessage({
    messageId: 'msg-1',
    groupJid: '120363@g.us',
    participantJid: '351920000000@s.whatsapp.net',
    pushName: 'Jose',
    text: 'prefiro aulas depois das 20h',
    timestamp: '2026-05-19T12:00:00.000Z',
  });
  const second = await store.observeGroupMessage({
    messageId: 'msg-2',
    groupJid: '120363@g.us',
    participantJid: '351920000000@s.whatsapp.net',
    pushName: 'Jose',
    text: 'tenho consulta no medico',
    timestamp: '2026-05-19T12:01:00.000Z',
  });

  const memory = await store.read();
  assert.equal(second.batch.status, 'pending_llm_review');
  assert.equal(memory.reviewBatches[0].messageCount, 2);

  const context = await store.contextForParticipant('351920000000@s.whatsapp.net');
  assert.match(context, /preferencia: prefiro aulas depois das 20h/u);
  assert.doesNotMatch(context, /medico/u);
});

async function createPaths() {
  const root = await mkdtemp(join(tmpdir(), 'lume-relationship-memory-'));
  return {
    runtimeRoot: join(root, 'runtime'),
  };
}
