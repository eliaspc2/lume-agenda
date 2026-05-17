import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CalendarStore } from '../src/calendar/calendar-store.js';
import { GroupStore } from '../src/calendar/group-store.js';
import { AlertScheduler } from '../src/calendar/scheduler.js';
import { resolvePaths } from '../src/config/paths.js';
import { MockWhatsAppGateway } from '../src/whatsapp/mock-gateway.js';

test('scheduler sends pending due alerts once', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-agenda-'));
  try {
    await mkdir(join(root, 'data', 'groups'), { recursive: true });
    await writeFile(join(root, 'data', 'groups', 'groups.json'), JSON.stringify({ schemaVersion: 1, groups: [] }), 'utf8');

    const paths = resolvePaths(root);
    const groupStore = new GroupStore(paths);
    await groupStore.addGroup({ jid: '120363@g.us', name: 'Turma' });

    const calendarStore = new CalendarStore(paths);
    const event = await calendarStore.addEvent({
      groupJid: '120363@g.us',
      title: 'Aula',
      startsAt: '2026-05-20T10:00:00+01:00',
      message: 'Lembrete',
      alerts: '30m',
    });

    const gateway = new MockWhatsAppGateway();
    const scheduler = new AlertScheduler({ calendarStore, whatsappGateway: gateway, logger: silentLogger() });
    const result = await scheduler.tick(new Date('2026-05-20T09:30:00+01:00'));

    assert.equal(result.sent, 1);
    assert.equal(gateway.sent.length, 1);

    const result2 = await scheduler.tick(new Date('2026-05-20T09:31:00+01:00'));
    assert.equal(result2.sent, 0);

    const stored = await calendarStore.readCalendar('120363@g.us');
    assert.equal(stored.events[0].eventId, event.eventId);
    assert.equal(stored.events[0].alerts[0].status, 'sent');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

function silentLogger() {
  return {
    info() {},
    warn() {},
    error() {},
  };
}
