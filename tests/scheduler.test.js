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

test('scheduler sends image alert when event has image metadata', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-agenda-image-alert-'));
  try {
    await mkdir(join(root, 'data', 'groups'), { recursive: true });
    await writeFile(join(root, 'data', 'groups', 'groups.json'), JSON.stringify({ schemaVersion: 1, groups: [] }), 'utf8');

    const paths = resolvePaths(root);
    const groupStore = new GroupStore(paths);
    await groupStore.addGroup({ jid: '120363@g.us', name: 'Turma' });

    const calendarStore = new CalendarStore(paths);
    await calendarStore.addEvent({
      groupJid: '120363@g.us',
      title: 'Aula com cartaz',
      startsAt: '2026-05-20T10:00:00+01:00',
      message: 'Lembrete com imagem',
      alerts: '30m',
      metadata: {
        imageUrl: 'https://example.com/cartaz.png',
      },
    });

    const gateway = new MockWhatsAppGateway();
    const scheduler = new AlertScheduler({ calendarStore, whatsappGateway: gateway, logger: silentLogger() });
    const result = await scheduler.tick(new Date('2026-05-20T09:30:00+01:00'));

    assert.equal(result.sent, 1);
    assert.equal(gateway.sent[0].kind, 'image');
    assert.equal(gateway.sent[0].chatJid, '120363@g.us');
    assert.equal(gateway.sent[0].caption, 'Lembrete com imagem');
    assert.equal(gateway.sent[0].imageUrl, 'https://example.com/cartaz.png');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('scheduler resolves relative image paths from repository root', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-agenda-image-path-'));
  try {
    await mkdir(join(root, 'data', 'groups'), { recursive: true });
    await mkdir(join(root, 'data', 'media', 'images', 'alerts'), { recursive: true });
    await writeFile(join(root, 'data', 'groups', 'groups.json'), JSON.stringify({ schemaVersion: 1, groups: [] }), 'utf8');
    await writeFile(join(root, 'data', 'media', 'images', 'alerts', 'cartaz.png'), 'fake', 'utf8');

    const paths = resolvePaths(root);
    const groupStore = new GroupStore(paths);
    await groupStore.addGroup({ jid: '120363@g.us', name: 'Turma' });

    const calendarStore = new CalendarStore(paths);
    await calendarStore.addEvent({
      groupJid: '120363@g.us',
      title: 'Aula com cartaz local',
      startsAt: '2026-05-20T10:00:00+01:00',
      message: 'Lembrete com imagem local',
      alerts: '30m',
      metadata: {
        imagePath: 'data/media/images/alerts/cartaz.png',
      },
    });

    const gateway = new MockWhatsAppGateway();
    const scheduler = new AlertScheduler({ calendarStore, whatsappGateway: gateway, logger: silentLogger() });
    await scheduler.tick(new Date('2026-05-20T09:30:00+01:00'));

    assert.equal(gateway.sent[0].kind, 'image');
    assert.equal(gateway.sent[0].imagePath, join(root, 'data', 'media', 'images', 'alerts', 'cartaz.png'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('course calendar sends default EFA alert to enabled course groups', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-agenda-course-'));
  try {
    await mkdir(join(root, 'data', 'groups'), { recursive: true });
    await mkdir(join(root, 'data', 'courses'), { recursive: true });
    await writeFile(join(root, 'data', 'groups', 'groups.json'), JSON.stringify({ schemaVersion: 1, groups: [] }), 'utf8');
    await writeFile(
      join(root, 'data', 'courses', 'courses.json'),
      JSON.stringify({
        schemaVersion: 1,
        courses: [
          {
            courseId: 'EFA',
            name: 'Curso EFA',
            enabled: true,
            defaultAlertPolicy: {
              kind: 'previous_day_time',
              time: '20:00',
              label: 'Dia anterior as 20:00',
            },
          },
        ],
      }),
      'utf8',
    );

    const paths = resolvePaths(root);
    const groupStore = new GroupStore(paths);
    await groupStore.addGroup({ jid: '120363efa@g.us', name: 'EFA Grupo', courseId: 'EFA' });

    const calendarStore = new CalendarStore(paths);
    await calendarStore.addEvent({
      courseId: 'EFA',
      title: 'Aula EFA',
      startsAt: '2026-05-20T10:00:00+01:00',
      message: 'Lembrete EFA',
      defaultAlertPolicy: {
        kind: 'previous_day_time',
        time: '20:00',
        label: 'Dia anterior as 20:00',
      },
    });

    const gateway = new MockWhatsAppGateway();
    const scheduler = new AlertScheduler({ calendarStore, whatsappGateway: gateway, logger: silentLogger() });
    const result = await scheduler.tick(new Date('2026-05-19T20:00:00+01:00'));

    assert.equal(result.sent, 1);
    assert.equal(gateway.sent[0].chatJid, '120363efa@g.us');
    assert.equal(gateway.sent[0].text, 'EFA Grupo - Amanhã, 20/05/2026, há Aula EFA às 10:00.');

    const stored = await calendarStore.readCourseCalendar('EFA');
    assert.equal(stored.events[0].alerts[0].status, 'sent');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('scheduler expires stale alerts instead of sending old messages on startup', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-agenda-stale-'));
  try {
    await mkdir(join(root, 'data', 'groups'), { recursive: true });
    await writeFile(join(root, 'data', 'groups', 'groups.json'), JSON.stringify({ schemaVersion: 1, groups: [] }), 'utf8');

    const paths = resolvePaths(root);
    const groupStore = new GroupStore(paths);
    await groupStore.addGroup({ jid: '120363@g.us', name: 'Turma' });

    const calendarStore = new CalendarStore(paths);
    await calendarStore.addEvent({
      groupJid: '120363@g.us',
      title: 'Aula antiga',
      startsAt: '2026-05-20T10:00:00+01:00',
      message: 'Lembrete antigo',
      alerts: '30m',
    });

    const gateway = new MockWhatsAppGateway();
    const scheduler = new AlertScheduler({
      calendarStore,
      whatsappGateway: gateway,
      logger: silentLogger(),
      maxAlertLatenessMinutes: 60,
    });
    const result = await scheduler.tick(new Date('2026-05-20T11:00:01+01:00'));

    assert.equal(result.sent, 0);
    assert.equal(result.failed, 1);
    assert.equal(gateway.sent.length, 0);

    const stored = await calendarStore.readCalendar('120363@g.us');
    assert.equal(stored.events[0].alerts[0].status, 'failed');
    assert.equal(stored.events[0].alerts[0].error, 'stale_alert_expired');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('calendar store prunes only events older than retention window', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-agenda-prune-'));
  try {
    await mkdir(join(root, 'data', 'groups'), { recursive: true });
    await writeFile(join(root, 'data', 'groups', 'groups.json'), JSON.stringify({ schemaVersion: 1, groups: [] }), 'utf8');

    const paths = resolvePaths(root);
    const groupStore = new GroupStore(paths);
    await groupStore.addGroup({ jid: '120363@g.us', name: 'Turma' });

    const calendarStore = new CalendarStore(paths);
    await calendarStore.addEvent({
      groupJid: '120363@g.us',
      title: 'Aula muito antiga',
      startsAt: '2026-05-01T10:00:00+01:00',
      message: 'Antiga',
      alerts: '30m',
    });
    await calendarStore.addEvent({
      groupJid: '120363@g.us',
      title: 'Aula recente',
      startsAt: '2026-05-15T10:00:00+01:00',
      message: 'Recente',
      alerts: '30m',
    });

    const result = await calendarStore.prunePastEvents({
      olderThanDays: 7,
      now: new Date('2026-05-17T12:00:00+01:00'),
    });

    assert.equal(result.removed, 1);

    const stored = await calendarStore.readCalendar('120363@g.us');
    assert.equal(stored.events.length, 1);
    assert.equal(stored.events[0].title, 'Aula recente');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('next events for a course group include its course calendar', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-agenda-next-course-'));
  try {
    await mkdir(join(root, 'data', 'groups'), { recursive: true });
    await mkdir(join(root, 'data', 'courses'), { recursive: true });
    await writeFile(join(root, 'data', 'groups', 'groups.json'), JSON.stringify({ schemaVersion: 1, groups: [] }), 'utf8');
    await writeFile(
      join(root, 'data', 'courses', 'courses.json'),
      JSON.stringify({
        schemaVersion: 1,
        courses: [{ courseId: 'EFA', name: 'Curso EFA', enabled: true }],
      }),
      'utf8',
    );

    const paths = resolvePaths(root);
    const groupStore = new GroupStore(paths);
    await groupStore.addGroup({ jid: '120363efa@g.us', name: 'EFA Grupo', courseId: 'EFA' });

    const calendarStore = new CalendarStore(paths);
    await calendarStore.addEvent({
      courseId: 'EFA',
      title: 'Aula EFA',
      startsAt: '2026-05-20T10:00:00+01:00',
      message: 'Lembrete EFA',
      alerts: '30m',
    });

    const events = await calendarStore.nextEventsForGroup('120363efa@g.us', new Date('2026-05-19T10:00:00+01:00'));
    assert.equal(events.length, 1);
    assert.equal(events[0].title, 'Aula EFA');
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
