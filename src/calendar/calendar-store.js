import { randomUUID } from 'node:crypto';

import { groupCalendarPath } from '../config/paths.js';
import { readJson, writeJson } from '../storage/json-store.js';
import { buildAlertSendAt, ensureValidDate, parseAlertTokens } from './time.js';

const EMPTY_CALENDAR = {
  schemaVersion: 1,
  events: [],
};

export class CalendarStore {
  constructor(paths) {
    this.paths = paths;
  }

  async listEvents(groupJid = null) {
    if (groupJid) {
      return (await this.readCalendar(groupJid)).events;
    }

    return [];
  }

  async addEvent(input) {
    ensureValidDate(input.startsAt, 'startsAt');
    const calendar = await this.readCalendar(input.groupJid);
    const eventId = input.eventId ?? `event_${randomUUID()}`;
    const message = input.message?.trim() || defaultMessage(input.title, input.startsAt);
    const alertTokens = parseAlertTokens(input.alerts);
    const event = {
      eventId,
      groupJid: input.groupJid,
      title: input.title.trim(),
      startsAt: new Date(input.startsAt).toISOString(),
      message,
      status: 'active',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      metadata: input.metadata ?? {},
      alerts: alertTokens.map((token) => ({
        alertId: `alert_${randomUUID()}`,
        sendAt: buildAlertSendAt(input.startsAt, token),
        status: 'pending',
        sentAt: null,
        failedAt: null,
        error: null,
        whatsAppMessageId: null,
        text: message,
        rule: token,
      })),
    };

    calendar.events.push(event);
    calendar.events.sort((left, right) => left.startsAt.localeCompare(right.startsAt));
    await this.writeCalendar(input.groupJid, calendar);
    return event;
  }

  async dueAlerts(now = new Date()) {
    const groups = await this.readGroups();
    const due = [];

    for (const group of groups.groups) {
      const calendar = await this.readCalendar(group.jid);

      for (const event of calendar.events) {
        if (event.status !== 'active') {
          continue;
        }

        for (const alert of event.alerts) {
          if (alert.status === 'pending' && Date.parse(alert.sendAt) <= now.getTime()) {
            due.push({ group, event, alert });
          }
        }
      }
    }

    due.sort((left, right) => left.alert.sendAt.localeCompare(right.alert.sendAt));
    return due;
  }

  async markAlertSent(groupJid, eventId, alertId, result, now = new Date()) {
    return this.updateAlert(groupJid, eventId, alertId, (alert) => ({
      ...alert,
      status: 'sent',
      sentAt: now.toISOString(),
      failedAt: null,
      error: null,
      whatsAppMessageId: result.messageId ?? null,
    }));
  }

  async markAlertFailed(groupJid, eventId, alertId, error, now = new Date()) {
    return this.updateAlert(groupJid, eventId, alertId, (alert) => ({
      ...alert,
      status: 'failed',
      failedAt: now.toISOString(),
      error: error instanceof Error ? error.message : String(error),
    }));
  }

  async nextEventsForGroup(groupJid, now = new Date(), limit = 5) {
    const events = (await this.readCalendar(groupJid)).events;
    return events
      .filter((event) => event.status === 'active')
      .filter((event) => Date.parse(event.startsAt) >= now.getTime())
      .sort((left, right) => left.startsAt.localeCompare(right.startsAt))
      .slice(0, limit);
  }

  async readCalendar(groupJid) {
    return readJson(groupCalendarPath(this.paths, groupJid), EMPTY_CALENDAR);
  }

  async writeCalendar(groupJid, calendar) {
    await writeJson(groupCalendarPath(this.paths, groupJid), calendar);
  }

  async readGroups() {
    return readJson(this.paths.groupsPath, { schemaVersion: 1, groups: [] });
  }

  async updateAlert(groupJid, eventId, alertId, update) {
    const calendar = await this.readCalendar(groupJid);
    const event = calendar.events.find((candidate) => candidate.eventId === eventId);
    if (!event) {
      throw new Error(`Unknown event: ${eventId}`);
    }

    const index = event.alerts.findIndex((candidate) => candidate.alertId === alertId);
    if (index < 0) {
      throw new Error(`Unknown alert: ${alertId}`);
    }

    event.alerts[index] = update(event.alerts[index]);
    event.updatedAt = new Date().toISOString();
    await this.writeCalendar(groupJid, calendar);
    return event.alerts[index];
  }
}

function defaultMessage(title, startsAt) {
  return `Lembrete: ${title} em ${new Date(startsAt).toLocaleString('pt-PT')}.`;
}
