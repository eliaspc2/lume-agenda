import { createHash } from 'node:crypto';
import { readJson, writeJson } from '../src/storage/json-store.js';
import { buildStandardAlertText, buildEventLabel } from '../src/calendar/alert-text.js';
import { resolvePaths } from '../src/config/paths.js';

const COURSE = 'WEB-CMS';
const GROUP = '120363433059145669@g.us';
const units = [
  {
    code: '02832',
    source: 'Cronograma UC02832 - Planear, instalar e configurar um sistema de gestão de conteúdos.pdf',
    classes: ['2026-11-30 20:00', '2026-12-07 19:00', '2026-12-16 21:00', '2026-12-22 18:00', '2026-12-29 18:00', '2027-01-06 21:00', '2027-01-19 20:00'],
    assessments: ['2026-12-08', '2026-12-17', '2026-12-23', '2026-12-30', '2027-01-07', '2027-01-20'],
    proof: '2027-01-30',
  },
  {
    code: '00627',
    source: 'Cronograma UC00627 - Instalar e configurar servidores Web .xlsx - Sheet1.pdf',
    classes: ['2027-01-18 19:00', '2027-01-26 19:00', '2027-02-05 19:00', '2027-02-15 19:00'],
    assessments: ['2027-01-27', '2027-02-06', '2027-02-16'],
    proof: '2027-02-24',
  },
  {
    code: '02833',
    source: 'Cronograma UC02833 - Conceber aplicações para a web na vertente frontend.xlsx - 2833.pdf',
    classes: ['2027-02-16 20:00', '2027-02-23 20:00', '2027-03-02 20:00', '2027-03-09 20:00', '2027-03-23 20:00'],
    assessments: ['2027-02-24', '2027-03-03', '2027-03-10', '2027-03-24'],
  },
  {
    code: '02834',
    source: 'Cronograma UC02834 - Desenvolver programação para a web.xlsx - 2834.pdf',
    classes: ['2027-03-24 20:00', '2027-04-06 20:00', '2027-04-13 20:00', '2027-04-20 20:00', '2027-04-27 20:00', '2027-05-04 20:00'],
    assessments: ['2027-04-07', '2027-04-14', '2027-04-21', '2027-04-28', '2027-05-05'],
  },
];

// Resolve wall-clock Lisbon times across the March daylight-saving transition.
function lisbonDate(date, time) {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const offset = new Intl.DateTimeFormat('en', {
    timeZone: 'Europe/Lisbon', timeZoneName: 'longOffset',
  }).formatToParts(new Date(wall)).find((part) => part.type === 'timeZoneName').value;
  const match = /GMT([+-])(\d{2}):(\d{2})/u.exec(offset);
  const minutes = match ? (Number(match[2]) * 60 + Number(match[3])) * (match[1] === '+' ? 1 : -1) : 0;
  return new Date(wall - minutes * 60_000);
}

function weekId(date) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const year = day.getUTCFullYear();
  const week = Math.ceil(((day - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

const paths = resolvePaths();
const path = `${paths.courseRoot}/${COURSE}/calendar.json`;
const calendar = await readJson(path, { schemaVersion: 1, events: [] });
const courseUnits = await readJson(`${paths.courseRoot}/course-units.json`, { courses: {} });
const courseInfo = { name: 'Desenvolvimento Web e Gestão de Conteúdos' };
const existing = new Map(calendar.events.map((event) => [event.eventId, event]));
const now = new Date().toISOString();
const imported = [];

function makeEvent(unit, title, date, time, isClass) {
  const startsAt = lisbonDate(date, time).toISOString();
  const eventId = `evt-${createHash('sha256').update(`${COURSE}:${title}:${startsAt}`).digest('hex').slice(0, 32)}`;
  if (existing.has(eventId)) {
    const stored = existing.get(eventId);
    if (/^AS\b/u.test(title)) stored.alerts = stored.alerts.filter((alert) => alert.status !== 'pending');
    imported.push(stored);
    return;
  }
  const event = {
    eventId, groupJid: null, courseId: COURSE, targetGroupJids: [GROUP],
    title, startsAt, message: '', status: 'active', createdAt: now, updatedAt: now,
    metadata: { source: unit.source, weekId: weekId(date), kind: isClass ? 'class' : 'deadline',
      ...(isClass ? { durationMinutes: 60 } : { deadlineTimeIsConvention: true }) },
    alerts: [],
  };
  function alert(suffix, sendAt, rule, customText = null) {
    const value = { alertId: `job-${eventId}-${suffix}`, sendAt: sendAt.toISOString(),
      status: 'pending', sentAt: null, failedAt: null, error: null, whatsAppMessageId: null,
      rule, metadata: { ...(customText ? { useCustomText: true } : {}), source: unit.source } };
    value.text = customText ?? buildStandardAlertText({ courseId: COURSE, event, alert: value, courseUnits, courseInfo });
    event.alerts.push(value);
  }
  if (isClass) {
    alert('same-day-16h', lisbonDate(date, '16:00'), '16:00 no proprio dia');
    alert('20-min-before', new Date(Date.parse(startsAt) - 20 * 60_000), '20 min antes');
    if (!title.startsWith('VC0 ')) alert('24h-after', new Date(Date.parse(startsAt) + 25 * 3_600_000), '24h depois');
    event.message = buildStandardAlertText({ courseId: COURSE, event, alert: { rule: 'evento' }, courseUnits, courseInfo });
  } else {
    const label = buildEventLabel({ courseId: COURSE, title, course: courseUnits.courses[COURSE] });
    event.message = `${courseInfo.name} - Hoje é o último dia para ${label}. Confirma que está tudo entregue. O cronograma não indica uma hora-limite exata.`;
    if (!/^AS\b/u.test(title)) alert('deadline-16h', lisbonDate(date, '16:00'), 'prazo no proprio dia', event.message);
  }
  imported.push(event);
}

for (const unit of units) {
  unit.classes.forEach((row, index) => {
    const [date, time] = row.split(' ');
    makeEvent(unit, `VC${index} UC${unit.code}`, date, time, true);
  });
  unit.assessments.forEach((date, index) => makeEvent(unit, `AS ${index + 1} - UC${unit.code}`, date, '23:59', false));
  if (unit.proof) makeEvent(unit, `Entrega de prova de competências - UC${unit.code}`, unit.proof, '23:59', false);
}
const ids = new Set(imported.map((event) => event.eventId));
calendar.events = [...calendar.events.filter((event) => !ids.has(event.eventId)), ...imported]
  .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
await writeJson(path, calendar);
console.log(`WEB-CMS: ${imported.length} eventos integrados, sem recriar envios existentes.`);
