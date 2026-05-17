#!/usr/bin/env node
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const DEFAULT_LUME_HUB_ROOT = '/home/eliaspc/Documentos/Git/lume-hub';
const DEFAULT_LUME_AGENDA_ROOT = '/home/eliaspc/Documentos/Git/lume-agenda';

const lumeHubRoot = resolve(process.env.LUME_HUB_ROOT ?? DEFAULT_LUME_HUB_ROOT);
const lumeAgendaRoot = resolve(process.env.LUME_AGENDA_ROOT ?? DEFAULT_LUME_AGENDA_ROOT);
const sourceDataRoot = join(lumeHubRoot, 'runtime/lxd/host-mounts/data');
const targetDataRoot = join(lumeAgendaRoot, 'data');
const timestamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
const backupRoot = join(sourceDataRoot, 'runtime/backups/lume-agenda-migration', timestamp);

const summary = {
  backupRoot,
  groupsMigrated: 0,
  groupCalendarsRemoved: 0,
  eventsMigrated: 0,
  notificationsMigrated: 0,
  targetCourseEvents: {},
  targetGroupEvents: {},
};

await backupSource();
const groups = await migrateGroups();
await migrateCalendars(groups);
await removeLumeHubCalendars();

process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);

async function backupSource() {
  await mkdir(backupRoot, { recursive: true });
  await cp(join(sourceDataRoot, 'groups'), join(backupRoot, 'groups'), {
    recursive: true,
    force: true,
  });

  for (const fileName of ['system-settings.json', 'instruction-queue.json', 'automations-fired-state.json']) {
    const sourcePath = join(sourceDataRoot, 'runtime', fileName);
    if (existsSync(sourcePath)) {
      await cp(sourcePath, join(backupRoot, fileName), { force: true });
    }
  }
}

async function migrateGroups() {
  const sourceGroupsRoot = join(sourceDataRoot, 'groups');
  const entries = await readdir(sourceGroupsRoot, { withFileTypes: true });
  const groups = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.endsWith('@g.us')) {
      continue;
    }

    const sourceGroupPath = join(sourceGroupsRoot, entry.name, 'group.json');
    if (!existsSync(sourceGroupPath)) {
      continue;
    }

    const sourceGroup = await readJson(sourceGroupPath);
    groups.push({
      jid: sourceGroup.groupJid,
      name: sourceGroup.preferredSubject ?? sourceGroup.groupJid,
      courseId: inferCourseId(sourceGroup.preferredSubject),
      enabled: sourceGroup.operationalSettings?.schedulingEnabled !== false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }

  groups.sort((left, right) => left.name.localeCompare(right.name));
  await writeJson(join(targetDataRoot, 'groups/groups.json'), {
    schemaVersion: 1,
    groups,
  });
  summary.groupsMigrated = groups.length;
  return new Map(groups.map((group) => [group.jid, group]));
}

async function migrateCalendars(groupsByJid) {
  const sourceGroupsRoot = join(sourceDataRoot, 'groups');
  const entries = await readdir(sourceGroupsRoot, { withFileTypes: true });
  const targetGroupCalendars = new Map();
  const targetCourseCalendars = new Map();

  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.endsWith('@g.us')) {
      continue;
    }

    const group = groupsByJid.get(entry.name);
    const calendarRoot = join(sourceGroupsRoot, entry.name, 'calendar');
    if (!existsSync(calendarRoot)) {
      continue;
    }

    const files = (await readdir(calendarRoot)).filter((file) => /^\d{4}-\d{2}\.json$/u.test(file));
    for (const file of files) {
      const sourceCalendar = await readJson(join(calendarRoot, file));

      for (const event of sourceCalendar.events ?? []) {
        const courseId = group?.courseId ?? inferCourseId(event.groupLabel);
        const migratedEvent = migrateEvent(event, courseId);
        const targetMap = courseId ? targetCourseCalendars : targetGroupCalendars;
        const targetId = courseId ?? event.groupJid;
        const targetCalendar = targetMap.get(targetId) ?? { schemaVersion: 1, events: [] };
        targetCalendar.events.push(migratedEvent);
        targetMap.set(targetId, targetCalendar);

        summary.eventsMigrated += 1;
        summary.notificationsMigrated += migratedEvent.alerts.length;
        if (courseId) {
          summary.targetCourseEvents[courseId] = (summary.targetCourseEvents[courseId] ?? 0) + 1;
        } else {
          summary.targetGroupEvents[event.groupJid] = (summary.targetGroupEvents[event.groupJid] ?? 0) + 1;
        }
      }
    }
  }

  for (const [courseId, calendar] of targetCourseCalendars) {
    sortCalendar(calendar);
    await writeJson(join(targetDataRoot, 'courses', courseId, 'calendar.json'), calendar);
  }

  for (const [groupJid, calendar] of targetGroupCalendars) {
    sortCalendar(calendar);
    await writeJson(join(targetDataRoot, 'groups', groupJid, 'calendar.json'), calendar);
  }
}

async function removeLumeHubCalendars() {
  const sourceGroupsRoot = join(sourceDataRoot, 'groups');
  const entries = await readdir(sourceGroupsRoot, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.endsWith('@g.us')) {
      continue;
    }

    const calendarRoot = join(sourceGroupsRoot, entry.name, 'calendar');
    if (!existsSync(calendarRoot)) {
      continue;
    }

    const files = (await readdir(calendarRoot)).filter((file) => /^\d{4}-\d{2}\.json$/u.test(file));
    for (const file of files) {
      await rm(join(calendarRoot, file), { force: true });
      summary.groupCalendarsRemoved += 1;
    }
  }
}

function migrateEvent(event, courseId) {
  return {
    eventId: event.eventId,
    groupJid: courseId ? null : event.groupJid,
    courseId,
    targetGroupJids: courseId ? [event.groupJid] : [],
    title: event.title,
    startsAt: event.eventAt,
    message: buildEventMessage(event),
    status: 'active',
    createdAt: event.metadata?.createdAt ?? event.eventAt,
    updatedAt: new Date().toISOString(),
    metadata: {
      migratedFrom: 'lume-hub',
      originalGroupJid: event.groupJid,
      originalGroupLabel: event.groupLabel,
      weekId: event.weekId,
      kind: event.kind,
      ...(event.metadata ?? {}),
    },
    alerts: (event.notifications ?? []).map((notification) => migrateNotification(event, notification)),
  };
}

function migrateNotification(event, notification) {
  return {
    alertId: notification.jobId,
    sendAt: notification.sendAt,
    status: normalizeNotificationStatus(notification.status),
    sentAt: notification.confirmedAt ?? notification.lastOutboundObservationAt ?? notification.preparedAt ?? null,
    failedAt: notification.lastError ? notification.preparedAt ?? null : null,
    error: notification.lastError ?? null,
    whatsAppMessageId: null,
    text: renderNotificationText(event, notification),
    rule: notification.ruleLabel ?? notification.ruleId,
    metadata: {
      migratedFrom: 'lume-hub',
      originalStatus: notification.status,
      preparedAt: notification.preparedAt ?? null,
      attempts: notification.attempts ?? 0,
      ruleId: notification.ruleId,
      ruleType: notification.ruleType,
    },
  };
}

function normalizeNotificationStatus(status) {
  if (status === 'pending') {
    return 'pending';
  }

  if (status === 'failed') {
    return 'failed';
  }

  if (status === 'suppressed' || status === 'disabled' || status === 'cancelled') {
    return 'cancelled';
  }

  return 'sent';
}

function renderNotificationText(event, notification) {
  const template = notification.messageTemplate?.trim();
  if (!template) {
    return buildEventMessage(event);
  }

  return template
    .replaceAll('{{event_title}}', event.title)
    .replaceAll('{{event_datetime}}', formatPtDateTime(event.eventAt))
    .replaceAll('{{event_date}}', formatPtDate(event.eventAt))
    .replaceAll('{{event_time}}', formatPtTime(event.eventAt))
    .replaceAll('{{group_label}}', event.groupLabel)
    .replaceAll('{{minutes_until_event}}', minutesBetween(notification.sendAt, event.eventAt))
    .replaceAll('{{minutes_since_event}}', minutesBetween(event.eventAt, notification.sendAt));
}

function buildEventMessage(event) {
  return `Lembrete: ${event.title} em ${formatPtDateTime(event.eventAt)}.`;
}

function inferCourseId(label) {
  const value = String(label ?? '').toUpperCase();
  if (value.includes('EFA')) {
    return 'EFA';
  }
  if (value.includes('CET')) {
    return 'CET';
  }
  return null;
}

function formatPtDateTime(value) {
  return new Date(value).toLocaleString('pt-PT', {
    timeZone: 'Europe/Lisbon',
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

function formatPtDate(value) {
  return new Date(value).toLocaleDateString('pt-PT', {
    timeZone: 'Europe/Lisbon',
  });
}

function formatPtTime(value) {
  return new Date(value).toLocaleTimeString('pt-PT', {
    timeZone: 'Europe/Lisbon',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function minutesBetween(left, right) {
  return String(Math.max(0, Math.round((Date.parse(right) - Date.parse(left)) / 60_000)));
}

function sortCalendar(calendar) {
  calendar.events.sort((left, right) => left.startsAt.localeCompare(right.startsAt));
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'));
}

async function writeJson(filePath, value) {
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}
