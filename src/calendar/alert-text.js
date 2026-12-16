import { readJson } from '../storage/json-store.js';

const DEFAULT_COURSE_UNITS = {
  schemaVersion: 1,
  courses: {},
};

const UNIT_CODE_PATTERN = /\b(?:UC|UFCD)?\s*(\d{4,5})\b/iu;

export async function loadCourseUnits(paths) {
  return readJson(`${paths.courseRoot}/course-units.json`, DEFAULT_COURSE_UNITS);
}

export function buildStandardAlertText({ courseId, event, alert, courseUnits, courseInfo = null }) {
  const course = courseUnits.courses?.[courseId] ?? {};
  const courseName = courseInfo?.name || course.name || courseId;
  const startsAt = new Date(event.startsAt);
  const eventLabel = buildEventLabel({ courseId, title: event.title, course })
    + buildClassDurationLabel(event);
  const date = formatDate(startsAt);
  const time = `*${formatTime(startsAt)}*`;

  if (isAssessmentEvent(event)) {
    return `${courseName} - Acabou o prazo de ${eventLabel}. Tem de estar tudo feito HOJE.`;
  }

  if (isDayBeforeAlert(alert)) {
    return `${courseName} - Amanhã, ${date}, há ${eventLabel} às ${time}.`;
  }

  if (isSameDayAlert(alert)) {
    return `${courseName} - Hoje, ${date}, há ${eventLabel} às ${time}.`;
  }

  const reminderMinutes = shortReminderMinutes(alert);
  if (reminderMinutes !== null) {
    const meetUrl = resolveEventMeetUrl(event, course);
    const linkLine = meetUrl ? `\nLink: ${meetUrl}` : '';
    return `${courseName} - Daqui a ${reminderMinutes} min: ${eventLabel} às ${time}.${linkLine}`;
  }

  if (isDayAfterAlert(alert)) {
    return `${courseName} - Já passaram 24h do final da aula ${eventLabel}. O teste já deveria estar feito.`;
  }

  return `${courseName} - ${eventLabel} em ${date} às ${time}.`;
}

export function resolveEventMeetUrl(event, course) {
  const unitLink = /^\s*(?:VC|CV)\d+\b/iu.test(event.title)
    ? course.meetUrlsByUnit?.[extractUnitCode(event.title)]
    : undefined;
  return event.metadata?.meetUrl ?? unitLink ?? course.meetUrl;
}

export function buildClassDurationLabel(event) {
  const minutes = event.metadata?.durationMinutes
    ?? (/^\s*(?:VC|CV)\d+\b/iu.test(event.title) ? 60 : null);
  if (!Number.isFinite(minutes) || minutes <= 0) return '';
  const hours = minutes / 60;
  return ` · aula de ${hours} ${hours === 1 ? 'hora' : 'horas'}`;
}

export function shouldKeepAlertForEvent(event, alert) {
  if (!isDayAfterAlert(alert)) {
    return true;
  }

  return shouldHaveDayAfterAlert(event);
}

export function shouldHaveDayAfterAlert(event) {
  const visit = parseVisitCode(event.title);
  return visit !== null && visit > 0;
}

export function buildEventLabel({ courseId, title, course }) {
  const unit = parseUnitToken(title);
  const code = unit?.code ?? null;
  const designation = code ? course.units?.[code] : null;
  if (!code || !designation) {
    return title;
  }

  const prefix = course.unitLabel || (courseId === 'EFA' ? 'UFCD' : 'UC');
  const session = title
    .slice(0, unit.index)
    .replace(/\s*[-–—]\s*$/u, '')
    .trim();
  const sessionPrefix = session ? `${session} - ` : '';
  const trainer = /^\s*(?:VC|CV)\d+\b/iu.test(title) ? course.trainersByUnit?.[code] : null;
  const trainerLabel = trainer ? ` com ${trainer}` : '';
  return `${sessionPrefix}${prefix} ${code} - ${designation}${trainerLabel}`;
}

export function extractUnitCode(title) {
  return parseUnitToken(title)?.code ?? null;
}

export function parseUnitToken(title) {
  const match = UNIT_CODE_PATTERN.exec(title);
  if (!match) {
    return null;
  }

  return {
    code: match[1],
    index: match.index,
  };
}

export function parseVisitCode(title) {
  const match = /\bVC\s*(\d+)\b/iu.exec(title);
  return match ? Number.parseInt(match[1], 10) : null;
}

export function isAssessmentEvent(event) {
  return /^\s*AS\b/iu.test(event.title);
}

export function isDayBeforeAlert(alert) {
  return /dia anterior|1 dia\(s\) antes|24h antes/iu.test(alert.rule ?? '');
}

function shortReminderMinutes(alert) {
  const match = /\b(15|20|25|30)\s*(?:min|m\b)/iu.exec(alert.rule ?? '');
  return match ? Number(match[1]) : null;
}

export function isSameDayAlert(alert) {
  return /pr[oó]prio dia|same-day/iu.test(alert.rule ?? '');
}

export function isDayAfterAlert(alert) {
  return /24h depois|1 dia depois/iu.test(alert.rule ?? '');
}

function formatDate(value) {
  return value.toLocaleDateString('pt-PT', {
    timeZone: 'Europe/Lisbon',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatTime(value) {
  return value.toLocaleTimeString('pt-PT', {
    timeZone: 'Europe/Lisbon',
    hour: '2-digit',
    minute: '2-digit',
  });
}
