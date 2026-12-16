#!/usr/bin/env node
import { createHash } from 'node:crypto';

import { buildStandardAlertText } from '../src/calendar/alert-text.js';
import { resolvePaths } from '../src/config/paths.js';
import { SHORT_REMINDER_MINUTES } from '../src/calendar/time.js';
import { readJson, writeJson } from '../src/storage/json-store.js';

process.env.TZ = 'Europe/Lisbon';

const COURSE_ID = 'CET-DADOS';
const SOURCE = 'Cronograma geral CEGICD 4-2026 TEC.pdf';
const SOURCE_REVISION = 'Cronograma geral CEGICD 4-2026 TEC 18-11-2026.pdf';
const EXPECTED_EVENT_COUNT = 149;
const SCHEDULE = `
2026-09-08 20:00 10672
2026-09-10 20:00 10788
2026-09-10 21:00 9950
2026-09-15 20:00 10788
2026-09-16 20:00 9950
2026-09-21 21:00 10788
2026-09-22 20:00 10672
2026-09-22 21:00 9950
2026-09-25 21:00 10788
2026-09-28 21:00 9950
2026-10-02 21:00 10788
2026-10-06 19:00 5409
2026-10-06 20:00 10672
2026-10-08 19:00 9950
2026-10-09 21:00 10796
2026-10-13 19:00 5409
2026-10-13 21:00 9950
2026-10-14 19:00 10796
2026-10-20 19:00 9950
2026-10-21 19:00 10796
2026-10-23 19:00 5409
2026-10-26 21:00 9950
2026-10-28 19:00 10796
2026-10-30 19:00 5409
2026-11-02 20:00 9950
2026-11-03 21:00 10797
2026-11-04 19:00 10795
2026-11-04 21:00 9188
2026-11-10 19:00 9950
2026-11-10 21:00 10797
2026-11-11 19:00 10795
2026-11-11 20:00 9188
2026-11-16 21:00 10797
2026-11-18 19:00 10795
2026-11-18 20:00 9188
2026-11-20 21:00 10797
2026-11-25 18:00 10797
2026-11-25 19:00 10795
2026-11-26 21:00 9188
2026-11-30 19:00 5144
2026-11-30 20:00 10805
2026-12-02 21:00 10797
2026-12-07 19:00 5144
2026-12-07 20:00 10805
2026-12-09 21:00 10797
2026-12-14 20:00 10805
2026-12-15 21:00 10797
2026-12-21 19:00 5144
2026-12-21 20:00 10805
2026-12-28 19:00 5144
2026-12-28 20:00 10805
2027-01-04 20:00 10805
2027-01-05 20:00 10798
2027-01-06 20:00 10799
2027-01-11 20:00 10805
2027-01-12 20:00 10798
2027-01-14 20:00 10799
2027-01-18 20:00 10805
2027-01-20 20:00 10798
2027-01-21 20:00 10799
2027-01-25 19:00 5745
2027-01-27 20:00 10798
2027-01-28 20:00 10799
2027-02-01 19:00 9187
2027-02-02 19:00 5745
2027-02-03 19:00 11003
2027-02-12 19:00 9187
2027-02-12 20:00 11003
2027-02-15 19:00 5745
2027-02-19 19:00 11003
2027-02-22 19:00 9187
2027-02-23 20:00 5745
2027-02-26 19:00 11003
2027-03-01 19:00 5745
2027-03-01 21:00 10800
2027-03-03 19:00 10806
2027-03-08 21:00 10800
2027-03-11 19:00 10806
2027-03-15 19:00 5745
2027-03-18 21:00 10800
2027-03-19 19:00 10806
2027-03-22 21:00 10807
2027-03-25 19:00 10806
2027-03-25 21:00 10800
2027-03-31 20:00 0683
2027-04-01 19:00 10808
2027-04-01 20:00 10807
2027-04-08 19:00 10808
2027-04-08 20:00 10807
2027-04-12 20:00 0683
2027-04-15 19:00 10808
2027-04-15 20:00 10807
2027-04-19 20:00 10801
2027-04-22 19:00 10808
2027-04-23 20:00 0683
2027-04-26 20:00 10801
2027-04-28 20:00 7825
2027-04-28 21:00 10802
2027-05-03 20:00 10801
2027-05-05 21:00 10802
2027-05-06 20:00 7825
2027-05-12 21:00 10802
2027-05-13 20:00 7825
2027-05-13 21:00 10801
2027-05-19 20:00 10809
2027-05-19 21:00 10802
2027-05-20 20:00 7825
2027-05-25 20:00 10809
2027-05-25 21:00 10810
2027-06-04 20:00 10802
2027-06-02 20:00 10809
2027-06-02 21:00 10810
2027-06-08 20:00 10809
2027-06-08 21:00 10810
2027-06-09 21:00 10802
2027-06-15 21:00 10803
2027-06-16 21:00 10802
2027-06-21 20:00 2166
2027-06-21 21:00 10803
2027-06-22 20:00 10811
2027-06-28 20:00 10803
2027-06-29 20:00 10811
2027-06-30 20:00 2166
2027-07-08 21:00 10803
2027-07-08 20:00 10811
2027-07-21 19:00 10811
2027-08-03 20:00 10811
2027-08-13 20:00 10811
2027-07-12 19:00 5064
2027-07-12 20:00 2166
2027-07-19 19:00 5064
2027-07-21 20:00 2166
2027-07-26 19:00 5064
2027-08-02 20:00 2166
2027-08-11 20:00 2166
2027-08-16 19:00 5064
2027-08-23 19:00 5064
2027-08-30 19:00 5064
2027-09-01 21:00 10804
2027-09-02 19:00 5143
2027-09-08 20:00 5143
2027-09-08 21:00 10804
2027-09-15 21:00 10804
2027-09-16 21:00 5143
2027-09-21 21:00 10804
2027-09-23 21:00 5143
2027-09-29 21:00 10804
2027-10-13 21:00 10804
2027-10-20 21:00 10804
`;

const paths = resolvePaths(process.cwd());
const courseUnits = await readJson(`${paths.courseRoot}/course-units.json`, { courses: {} });
const unitMeetUrls = courseUnits.courses?.[COURSE_ID]?.meetUrlsByUnit ?? {};
const courseInfo = (await readJson(`${paths.courseRoot}/courses.json`, { courses: [] }))
  .courses.find((course) => course.courseId === COURSE_ID);
const calendarPath = `${paths.courseRoot}/${COURSE_ID}/calendar.json`;
const existingCalendar = await readJson(calendarPath, { schemaVersion: 1, events: [] });
const existingById = new Map(existingCalendar.events.map((event) => [event.eventId, event]));
const rows = SCHEDULE.trim().split('\n').map(parseScheduleRow).sort((left, right) => left.local.localeCompare(right.local));

if (rows.length !== EXPECTED_EVENT_COUNT) {
  throw new Error(`Expected ${EXPECTED_EVENT_COUNT} events, found ${rows.length}.`);
}

const vcByUnit = new Map();
const generatedAt = new Date().toISOString();
const scheduledEvents = rows.map(({ local, unitCode }) => {
  const visit = vcByUnit.get(unitCode) ?? 0;
  vcByUnit.set(unitCode, visit + 1);
  return buildEvent({ local, unitCode, visit, generatedAt, courseUnits, courseInfo, unitMeetUrls });
});
const scheduledIds = new Set(scheduledEvents.map((event) => event.eventId));
const now = new Date();
const removed = existingCalendar.events.filter((event) =>
  event.metadata?.source === SOURCE && !scheduledIds.has(event.eventId) && new Date(event.startsAt) > now);
if (removed.some((event) => event.alerts.some((alert) => alert.status === 'sent'))) {
  throw new Error('A removed future event has sent alerts; reconcile it manually before importing.');
}
const retainedEvents = existingCalendar.events.filter((event) => !removed.includes(event));
const additions = scheduledEvents.filter((event) => !existingById.has(event.eventId) && new Date(event.startsAt) > now);
const events = [...retainedEvents, ...additions]
  .sort((left, right) => left.startsAt.localeCompare(right.startsAt));

await writeJson(calendarPath, { schemaVersion: 1, events });
process.stdout.write(`Added ${additions.length} events, removed ${removed.length} superseded events, retained ${retainedEvents.length} existing events.\n`);

function parseScheduleRow(line) {
  const match = /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s+(\d{4,5})$/u.exec(line.trim());
  if (!match) {
    throw new Error(`Invalid schedule row: ${line}`);
  }
  return { local: `${match[1]}T${match[2]}:00`, unitCode: match[3] };
}

function buildEvent({ local, unitCode, visit, generatedAt, courseUnits, courseInfo, unitMeetUrls }) {
  const startsAt = new Date(local);
  const stableKey = `${COURSE_ID}:${local}:${unitCode}`;
  const eventId = `evt-${stableId(stableKey)}`;
  const title = `VC${visit} UFCD${unitCode}`;
  const metadata = {
    source: SOURCE,
    sourceRevision: SOURCE_REVISION,
    sourceCourseCode: 'CEGICD 4-2026 TEC',
    weekId: isoWeekId(startsAt),
    ...(unitMeetUrls[unitCode]
      ? { meetUrl: unitMeetUrls[unitCode] }
      : {}),
  };
  const event = {
    eventId,
    groupJid: null,
    courseId: COURSE_ID,
    targetGroupJids: [],
    title,
    startsAt: startsAt.toISOString(),
    message: '',
    status: 'active',
    createdAt: generatedAt,
    updatedAt: generatedAt,
    metadata,
    alerts: [],
  };

  event.alerts = [
    buildAlert(event, 'same-day-16h', atLocalTime(startsAt, 16, 0), '16:00 no proprio dia', courseUnits, courseInfo),
    buildAlert(event, '20-min-before', new Date(startsAt.getTime() - SHORT_REMINDER_MINUTES * 60_000), `${SHORT_REMINDER_MINUTES} min antes`, courseUnits, courseInfo),
    ...(visit > 0
      ? [buildAlert(event, '24h-after', new Date(startsAt.getTime() + 25 * 60 * 60_000), '24h depois', courseUnits, courseInfo)]
      : []),
  ];
  event.message = buildStandardAlertText({
    courseId: COURSE_ID,
    event,
    alert: { rule: 'evento' },
    courseUnits,
    courseInfo,
  });
  return event;
}

function buildAlert(event, suffix, sendAt, rule, courseUnits, courseInfo) {
  const alert = {
    alertId: `job-${event.eventId}-${suffix}`,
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
      sourceRevision: SOURCE_REVISION,
      ruleId: `cet-dados-${suffix}`,
    },
  };
  alert.text = buildStandardAlertText({ courseId: COURSE_ID, event, alert, courseUnits, courseInfo });
  return alert;
}

function atLocalTime(date, hours, minutes) {
  const value = new Date(date);
  value.setHours(hours, minutes, 0, 0);
  return value;
}

function stableId(value) {
  const hex = createHash('sha256').update(value).digest('hex').slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function isoWeekId(date) {
  const local = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const weekday = local.getDay() || 7;
  local.setDate(local.getDate() + 4 - weekday);
  const yearStart = new Date(local.getFullYear(), 0, 1);
  const week = Math.ceil((((local - yearStart) / 86_400_000) + 1) / 7);
  return `${local.getFullYear()}-W${String(week).padStart(2, '0')}`;
}
