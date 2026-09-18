#!/usr/bin/env node
import { createHash } from 'node:crypto';

import { buildStandardAlertText } from '../src/calendar/alert-text.js';
import { resolvePaths } from '../src/config/paths.js';
import { readJson, writeJson } from '../src/storage/json-store.js';

const COURSE_ID = 'CET-CIBER';
const SOURCE = 'Cronograma out a de 2026_v2.pdf';
const REPLACED_SOURCES = new Set(['Cronograma out a dez 2026.pdf', SOURCE]);
const GROUP_JID = '120363407086801381@g.us';
const SCHEDULE = `
2026-10-06 20:00 VC3 00616
2026-10-08 20:00 VC3 01482
2026-10-08 21:00 VC0 01483
2026-10-13 21:00 VC1 01480
2026-10-14 20:00 VC4 01482
2026-10-19 21:00 VC2 01480
2026-10-21 20:00 VC5 01482
2026-10-27 21:00 VC3 01480
2026-10-28 20:00 VC1 01483
2026-11-03 21:00 VC4 01480
2026-11-04 20:00 VC2 01483
2026-11-06 21:00 VC0 01486
2026-11-11 20:00 VC3 01483
2026-11-18 20:00 VC4 01483
2026-11-19 20:00 VC5 01480
2026-11-19 21:00 VC1 01486
2026-11-23 21:00 VC6 01480
2026-11-24 20:00 VC5 01483
2026-11-24 21:00 VC2 01486
2026-12-02 20:00 VC0 01485
2026-12-02 21:00 VC3 01486
2026-12-03 20:00 VC3 01486
2026-12-09 20:00 VC1 01485
2026-12-10 20:00 VC4 01486
2026-12-15 20:00 VC5 01486
2026-12-16 20:00 VC2 01485
2026-12-22 20:00 VC6 01486
2026-12-23 20:00 VC3 01485
`;

const paths = resolvePaths(process.cwd());
const calendarPath = `${paths.courseRoot}/${COURSE_ID}/calendar.json`;
const courseUnits = await readJson(`${paths.courseRoot}/course-units.json`, { courses: {} });
const courseInfo = (await readJson(`${paths.courseRoot}/courses.json`, { courses: [] }))
  .courses.find((course) => course.courseId === COURSE_ID);
const calendar = await readJson(calendarPath, { schemaVersion: 1, events: [] });
const existingById = new Map(calendar.events.map((event) => [event.eventId, event]));
const generatedAt = new Date().toISOString();

const scheduledEvents = SCHEDULE.trim()
  .split('\n')
  .map(parseRow)
  .map((row) => buildEvent(row, courseUnits, courseInfo, generatedAt))
  .map((event) => preserveDeliveryHistory(event, existingById.get(event.eventId)));
const retainedEvents = calendar.events.filter((event) => !REPLACED_SOURCES.has(event.metadata?.source));
const events = [...retainedEvents, ...scheduledEvents]
  .sort((left, right) => left.startsAt.localeCompare(right.startsAt));

await writeJson(calendarPath, { schemaVersion: 1, events });
process.stdout.write(`Imported ${scheduledEvents.length} CET Cibersegurança events and retained ${retainedEvents.length} existing events.\n`);

function parseRow(line) {
  const match = /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s+(VC\d+)\s+(\d{5})$/u.exec(line.trim());
  if (!match) throw new Error(`Invalid schedule row: ${line}`);
  return { date: match[1], time: match[2], visit: match[3], unitCode: match[4] };
}

function buildEvent({ date, time, visit, unitCode }, courseUnits, courseInfo, generatedAt) {
  const startsAt = localDate(date, time);
  const eventId = `evt-${stableId(`${COURSE_ID}:${date}:${time}:${visit}:${unitCode}`)}`;
  const event = {
    eventId,
    groupJid: null,
    courseId: COURSE_ID,
    targetGroupJids: [GROUP_JID],
    title: `${visit} UC${unitCode}`,
    startsAt: startsAt.toISOString(),
    message: '',
    status: 'active',
    createdAt: generatedAt,
    updatedAt: generatedAt,
    metadata: {
      source: SOURCE,
      originalGroupJid: GROUP_JID,
      originalGroupLabel: 'CET Cibersegurança',
      weekId: isoWeekId(startsAt),
      kind: 'generic',
      durationMinutes: 60,
      notes: `Extraído do ${SOURCE}`,
    },
    alerts: [],
  };
  const visitNumber = Number.parseInt(visit.slice(2), 10);
  event.alerts = [
    buildAlert(event, 'same-day-17h', atLocalTime(startsAt, 17, 0), '17:00 no proprio dia', courseUnits, courseInfo),
    buildAlert(event, '30-min-before', new Date(startsAt.getTime() - 30 * 60_000), '30 min antes', courseUnits, courseInfo),
    ...(visitNumber > 0
      ? [buildAlert(event, '24h-after', new Date(startsAt.getTime() + 24 * 60 * 60_000), '24h depois', courseUnits, courseInfo)]
      : []),
  ];
  event.message = buildStandardAlertText({ courseId: COURSE_ID, event, alert: { rule: 'evento' }, courseUnits, courseInfo });
  return event;
}

function buildAlert(event, suffix, sendAt, rule, courseUnits, courseInfo) {
  const alert = {
    alertId: `job-${event.eventId}-cet-${suffix}`,
    sendAt: sendAt.toISOString(),
    status: 'pending',
    sentAt: null,
    failedAt: null,
    error: null,
    whatsAppMessageId: null,
    text: '',
    rule,
    metadata: {
      source: SOURCE,
      originalStatus: 'pending',
      preparedAt: null,
      attempts: 0,
      ruleId: `cet-${suffix}`,
      ruleType: suffix === 'same-day-17h' ? 'fixed_local_time' : 'relative_to_event',
    },
  };
  alert.text = buildStandardAlertText({ courseId: COURSE_ID, event, alert, courseUnits, courseInfo });
  return alert;
}

function preserveDeliveryHistory(event, existing) {
  if (!existing) return event;
  const alertsById = new Map((existing.alerts ?? []).map((alert) => [alert.alertId, alert]));
  return {
    ...event,
    createdAt: existing.createdAt ?? event.createdAt,
    updatedAt: existing.updatedAt ?? event.updatedAt,
    alerts: event.alerts.map((alert) => {
      const previous = alertsById.get(alert.alertId);
      return previous
        ? {
            ...alert,
            status: previous.status,
            sentAt: previous.sentAt ?? null,
            failedAt: previous.failedAt ?? null,
            error: previous.error ?? null,
            whatsAppMessageId: previous.whatsAppMessageId ?? null,
          }
        : alert;
    }),
  };
}

function localDate(date, time) {
  const offset = date < '2026-10-25' ? '+01:00' : '+00:00';
  return new Date(`${date}T${time}:00${offset}`);
}

function atLocalTime(startsAt, hour, minute) {
  const local = startsAt.toLocaleDateString('en-CA', { timeZone: 'Europe/Lisbon' });
  return localDate(local, `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`);
}

function stableId(value) {
  return createHash('sha256').update(value).digest('hex').slice(0, 32);
}

function isoWeekId(date) {
  const local = new Date(date.toLocaleString('en-US', { timeZone: 'Europe/Lisbon' }));
  const day = local.getDay() || 7;
  local.setDate(local.getDate() + 4 - day);
  const yearStart = new Date(local.getFullYear(), 0, 1);
  const week = Math.ceil((((local - yearStart) / 86_400_000) + 1) / 7);
  return `${local.getFullYear()}-W${String(week).padStart(2, '0')}`;
}
