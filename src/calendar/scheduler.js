import { isAbsolute, resolve } from 'node:path';

import { readJson, writeJson } from '../storage/json-store.js';
import { buildClassDurationLabel, buildEventLabel, loadCourseUnits } from './alert-text.js';

export class AlertScheduler {
  constructor({ calendarStore, whatsappGateway, logger = console, maxAlertLatenessMinutes = 180 }) {
    this.calendarStore = calendarStore;
    this.whatsappGateway = whatsappGateway;
    this.logger = logger;
    this.maxAlertLatenessMs = maxAlertLatenessMinutes * 60 * 1000;
    this.running = false;
  }

  async tick(now = new Date()) {
    if (this.running) {
      return { skipped: true, sent: 0, failed: 0 };
    }

    if (!isGatewayReady(this.whatsappGateway)) {
      this.logger.warn?.('[scheduler] skipped: WhatsApp not ready', {
        state: this.whatsappGateway.getConnectionState?.().state ?? null,
      });
      return { skipped: true, sent: 0, failed: 0, reason: 'whatsapp_not_ready' };
    }

    this.running = true;
    let sent = 0;
    let failed = 0;
    let retryable = 0;

    try {
      const dueAlerts = await this.calendarStore.dueAlerts(now);

      for (const { group, event, alert } of dueAlerts) {
        const ownerId = event.courseId ?? group.jid;
        const ownerType = event.courseId ? 'course' : 'group';

        try {
          if (this.isStale(alert, now)) {
            throw new Error('stale_alert_expired');
          }

          const text = alert.text || event.message;
          const image = resolveImagePath(this.calendarStore.paths.root, imageForAlert(event, alert));
          const idempotencyKey = `${alert.alertId}:${group.jid}`;
          const result = image && typeof this.whatsappGateway.sendImage === 'function'
            ? await this.whatsappGateway.sendImage({
              chatJid: group.jid,
              caption: text,
              idempotencyKey,
              ...image,
            })
            : await this.whatsappGateway.sendText({
              chatJid: group.jid,
              text,
              idempotencyKey,
            });
          await this.calendarStore.markAlertSent(ownerId, event.eventId, alert.alertId, result, now, ownerType);
          sent += 1;
          this.logger.info?.('[scheduler] sent', { groupJid: group.jid, eventId: event.eventId, alertId: alert.alertId });
        } catch (error) {
          if (isTransientConnectionError(error)) {
            retryable += 1;
            this.logger.warn?.('[scheduler] retry later', {
              groupJid: group.jid,
              eventId: event.eventId,
              alertId: alert.alertId,
              error,
            });
            continue;
          }

          await this.calendarStore.markAlertFailed(ownerId, event.eventId, alert.alertId, error, now, ownerType);
          failed += 1;
          this.logger.error?.('[scheduler] failed', { groupJid: group.jid, eventId: event.eventId, alertId: alert.alertId, error });
        }
      }

      return { skipped: false, sent, failed, retryable };
    } finally {
      this.running = false;
    }
  }

  isStale(alert, now) {
    return now.getTime() - Date.parse(alert.sendAt) > this.maxAlertLatenessMs;
  }
}

function isGatewayReady(whatsappGateway) {
  const state = whatsappGateway.getConnectionState?.().state;
  return !state || state === 'open' || state === 'mock';
}

function isTransientConnectionError(error) {
  const message = error instanceof Error ? error.message : String(error);
  const statusCode = error?.output?.statusCode;
  return statusCode === 428
    || /connection closed|socket is not connected|not connected|timed out waiting for message/iu.test(message);
}

export class WeeklyAgendaScheduler {
  constructor({
    calendarStore,
    whatsappGateway,
    logger = console,
    settings = {},
    statePath = null,
    nowProvider = () => new Date(),
  }) {
    this.calendarStore = calendarStore;
    this.whatsappGateway = whatsappGateway;
    this.logger = logger;
    this.settings = {
      enabled: true,
      dayOfWeek: 5,
      time: '22:00',
      includeEmptyGroups: false,
      ...(settings ?? {}),
    };
    this.statePath = statePath ?? `${calendarStore.paths.runtimeRoot}/weekly-agenda-state.json`;
    this.nowProvider = nowProvider;
    this.running = false;
  }

  async tick(now = this.nowProvider()) {
    if (this.running) {
      return { skipped: true, sent: 0, failed: 0 };
    }

    if (this.settings.enabled === false || !isWeeklyAgendaDue(now, this.settings)) {
      return { skipped: true, sent: 0, failed: 0 };
    }

    this.running = true;
    let sent = 0;
    let failed = 0;

    try {
      const window = nextLisbonWeekWindow(now);
      const state = await this.readState();
      const groups = (await this.calendarStore.readGroups()).groups
        .filter((group) => group.enabled !== false);
      const courseUnits = await loadCourseUnits(this.calendarStore.paths);

      for (const group of groups) {
        const key = `${window.weekId}:${group.jid}`;
        if (state.sent?.[key]) {
          continue;
        }

        try {
          const events = await this.calendarStore.eventsForGroupBetween(group.jid, window.start, window.end);
          if (events.length === 0 && this.settings.includeEmptyGroups === false) {
            state.sent[key] = {
              skippedAt: now.toISOString(),
              reason: 'empty_week',
            };
            await this.writeState(state);
            continue;
          }

          const text = await buildWeeklyAgendaText({
            group,
            events,
            window,
            courseUnits,
          });
          const result = await this.whatsappGateway.sendText({
            chatJid: group.jid,
            text,
            idempotencyKey: `weekly-agenda:${window.weekId}:${group.jid}`,
          });
          state.sent[key] = {
            sentAt: now.toISOString(),
            messageId: result.messageId ?? null,
            eventCount: events.length,
          };
          await this.writeState(state);
          sent += 1;
          this.logger.info?.('[weekly-agenda] sent', { groupJid: group.jid, weekId: window.weekId, eventCount: events.length });
        } catch (error) {
          failed += 1;
          this.logger.error?.('[weekly-agenda] failed', {
            groupJid: group.jid,
            weekId: window.weekId,
            error,
          });
        }
      }

      return { skipped: false, sent, failed };
    } finally {
      this.running = false;
    }
  }

  async readState() {
    const state = await readJson(this.statePath, { schemaVersion: 1, sent: {} });
    return {
      schemaVersion: 1,
      sent: state.sent ?? {},
    };
  }

  async writeState(state) {
    await writeJson(this.statePath, {
      schemaVersion: 1,
      sent: state.sent ?? {},
    });
  }
}

function imageForAlert(event, alert) {
  const imagePath = alert.imagePath ?? alert.metadata?.imagePath ?? event.metadata?.imagePath;
  if (imagePath) {
    return {
      imagePath,
      mimetype: alert.mimetype ?? alert.metadata?.mimetype ?? event.metadata?.imageMimeType ?? event.metadata?.mimetype,
    };
  }

  const imageUrl = alert.imageUrl ?? alert.metadata?.imageUrl ?? event.metadata?.imageUrl;
  if (imageUrl) {
    return {
      imageUrl,
      mimetype: alert.mimetype ?? alert.metadata?.mimetype ?? event.metadata?.imageMimeType ?? event.metadata?.mimetype,
    };
  }

  return null;
}

async function buildWeeklyAgendaText({ group, events, window, courseUnits }) {
  const weekLabel = `${formatLisbonDate(window.start)} a ${formatLisbonDate(addDays(window.end, -1))}`;
  if (events.length === 0) {
    return [
      `Boa noite, ${group.name}.`,
      `Para a próxima semana (${weekLabel}) não tenho eventos marcados.`,
      'Se surgir alguma coisa, eu aviso por aqui.',
    ].join('\n');
  }

  const lines = [
    `Boa noite, ${group.name}.`,
    `Agenda da próxima semana (${weekLabel}): ${events.length === 1 ? '1 evento' : `${events.length} eventos`}.`,
  ];
  const days = groupEventsByLisbonDay(events);
  const busyDays = days.filter((day) => day.events.length > 1);
  if (busyDays.length > 0) {
    lines.push(`Atenção: ${busyDays.map((day) => `${day.label} tem ${day.events.length} eventos`).join('; ')}.`);
  }

  for (const day of days) {
    lines.push('');
    lines.push(`${day.label}:`);
    for (const event of day.events) {
      lines.push(`- *${formatLisbonTime(event.startsAt)}* - ${formatWeeklyEventTitle({ event, group, courseUnits })}${buildClassDurationLabel(event)}`);
    }
  }

  lines.push('');
  lines.push('Fica organizado. Boa semana!');
  return lines.join('\n');
}

function formatWeeklyEventTitle({ event, group, courseUnits }) {
  if (!group.courseId) {
    return event.title;
  }

  const course = courseUnits.courses?.[group.courseId] ?? {};
  return buildEventLabel({ courseId: group.courseId, title: event.title, course });
}

function isWeeklyAgendaDue(now, settings) {
  const local = lisbonDateParts(now);
  const [hour, minute] = parseLocalTime(settings.time ?? '20:00');
  const configuredDay = settings.dayOfWeek ?? 0;
  const daysSinceScheduledTime = (local.weekday - configuredDay + 7) % 7;
  if (daysSinceScheduledTime === 0) {
    return local.hour > hour || (local.hour === hour && local.minute >= minute);
  }

  // A Friday digest still describes the coming Monday-Sunday window on Saturday and Sunday.
  return configuredDay === 5 && daysSinceScheduledTime <= 2;
}

function nextLisbonWeekWindow(now) {
  const today = lisbonDateParts(now);
  const daysUntilNextMonday = today.weekday === 0 ? 1 : 8 - today.weekday;
  const startParts = addDaysToParts(today, daysUntilNextMonday);
  const endParts = addDaysToParts(startParts, 7);
  const start = lisbonInstant(startParts.year, startParts.month, startParts.day, 0, 0);
  const end = lisbonInstant(endParts.year, endParts.month, endParts.day, 0, 0);
  return {
    start,
    end,
    weekId: isoWeekId(start),
  };
}

function groupEventsByLisbonDay(events) {
  const groups = new Map();
  for (const event of events) {
    const parts = lisbonDateParts(event.startsAt);
    const key = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
    if (!groups.has(key)) {
      groups.set(key, {
        label: formatLisbonWeekdayDate(event.startsAt),
        events: [],
      });
    }
    groups.get(key).events.push(event);
  }

  return [...groups.values()];
}

function formatLisbonDate(value) {
  return new Intl.DateTimeFormat('pt-PT', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'Europe/Lisbon',
  }).format(new Date(value));
}

function formatLisbonWeekdayDate(value) {
  return new Intl.DateTimeFormat('pt-PT', {
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    timeZone: 'Europe/Lisbon',
  }).format(new Date(value));
}

function formatLisbonTime(value) {
  return new Intl.DateTimeFormat('pt-PT', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Lisbon',
  }).format(new Date(value));
}

function lisbonDateParts(value) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Lisbon',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(value));
  const get = (type) => Number(parts.find((part) => part.type === type).value);
  const date = new Date(Date.UTC(get('year'), get('month') - 1, get('day'), 12, 0, 0));
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    weekday: date.getUTCDay(),
  };
}

function addDaysToParts(parts, days) {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days, 12, 0, 0));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function addDays(value, days) {
  const parts = lisbonDateParts(value);
  const next = addDaysToParts(parts, days);
  return lisbonInstant(next.year, next.month, next.day, parts.hour, parts.minute);
}

function lisbonInstant(year, month, day, hour, minute) {
  let instant = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
  for (let index = 0; index < 3; index += 1) {
    const actual = lisbonDateParts(instant);
    const desiredUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
    const actualAsUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, 0);
    const diff = desiredUtc - actualAsUtc;
    if (diff === 0) {
      break;
    }
    instant = new Date(instant.getTime() + diff);
  }
  return instant;
}

function isoWeekId(value) {
  const parts = lisbonDateParts(value);
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12, 0, 0));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((date - yearStart) / 86_400_000) + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function parseLocalTime(value) {
  const match = String(value).match(/^(\d{1,2}):(\d{2})$/u);
  if (!match) {
    return [20, 0];
  }
  return [Number(match[1]), Number(match[2])];
}

function resolveImagePath(rootPath, image) {
  if (!image?.imagePath || isAbsolute(image.imagePath)) {
    return image;
  }

  return {
    ...image,
    imagePath: resolve(rootPath, image.imagePath),
  };
}
