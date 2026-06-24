import { randomUUID } from 'node:crypto';

import { courseCalendarPath, groupCalendarPath } from '../config/paths.js';
import { buildDefaultAlertMessage } from '../assistant/response-style.js';
import { readJson, writeJson } from '../storage/json-store.js';
import { buildStandardAlertText, loadCourseUnits, shouldKeepAlertForEvent } from './alert-text.js';
import { buildAlertSendAt, buildPolicyAlertSendAt, ensureValidDate, parseAlertTokens } from './time.js';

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
    const calendar = input.courseId
      ? await this.readCourseCalendar(input.courseId)
      : await this.readCalendar(input.groupJid);
    const eventId = input.eventId ?? `event_${randomUUID()}`;
    const message = input.message?.trim() || buildDefaultAlertMessage({
      title: input.title,
      startsAt: input.startsAt,
      groupName: input.groupName ?? null,
    });
    const alertTokens = input.defaultAlertPolicy ? [] : parseAlertTokens(input.alerts);
    const event = {
      eventId,
      groupJid: input.groupJid ?? null,
      courseId: input.courseId ?? null,
      targetGroupJids: input.targetGroupJids ?? [],
      title: input.title.trim(),
      startsAt: new Date(input.startsAt).toISOString(),
      message,
      status: 'active',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      metadata: input.metadata ?? {},
      alerts: input.defaultAlertPolicy
        ? [buildPolicyAlert(input.startsAt, input.defaultAlertPolicy, message)]
        : alertTokens.map((token) => ({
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

    if (input.courseId) {
      const courseUnits = await loadCourseUnits(this.paths);
      const courseInfo = await this.findCourse(input.courseId);
      event.alerts = event.alerts
        .filter((alert) => shouldKeepAlertForEvent(event, alert))
        .map((alert) => ({
          ...alert,
          text: buildStandardAlertText({ courseId: input.courseId, event, alert, courseUnits, courseInfo }),
        }));
      event.message = buildStandardAlertText({
        courseId: input.courseId,
        event,
        alert: { rule: 'evento' },
        courseUnits,
        courseInfo,
      });
    }

    calendar.events.push(event);
    calendar.events.sort((left, right) => left.startsAt.localeCompare(right.startsAt));
    if (input.courseId) {
      await this.writeCourseCalendar(input.courseId, calendar);
    } else {
      await this.writeCalendar(input.groupJid, calendar);
    }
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

    const courses = await this.readCourses();
    const courseUnits = await loadCourseUnits(this.paths);
    for (const course of courses.courses) {
      if (course.enabled === false) {
        continue;
      }

      const calendar = await this.readCourseCalendar(course.courseId);
      const targetGroups = groups.groups.filter((group) => group.enabled !== false && group.courseId === course.courseId);

      for (const event of calendar.events) {
        if (event.status !== 'active') {
          continue;
        }

        const explicitTargets = new Set(event.targetGroupJids ?? []);
        const eventTargets = explicitTargets.size > 0
          ? targetGroups.filter((group) => explicitTargets.has(group.jid))
          : targetGroups;

        for (const alert of event.alerts) {
          if (alert.status === 'pending' && Date.parse(alert.sendAt) <= now.getTime()) {
            for (const group of eventTargets) {
              const targetCourseInfo = {
                ...course,
                name: group.name || course.name,
              };
              due.push({
                group,
                course,
                event,
                alert: {
                  ...alert,
                  text: buildStandardAlertText({ courseId: course.courseId, event, alert, courseUnits, courseInfo: targetCourseInfo }),
                },
              });
            }
          }
        }
      }
    }

    due.sort((left, right) => left.alert.sendAt.localeCompare(right.alert.sendAt));
    return due;
  }

  async prunePastEvents({ olderThanDays = 7, now = new Date() } = {}) {
    const cutoff = now.getTime() - olderThanDays * 24 * 60 * 60 * 1000;
    const result = {
      removed: 0,
      calendars: [],
    };

    const groups = await this.readGroups();
    for (const group of groups.groups) {
      const removed = await this.pruneCalendar({
        ownerId: group.jid,
        ownerType: 'group',
        cutoff,
      });
      if (removed > 0) {
        result.calendars.push({ ownerType: 'group', ownerId: group.jid, removed });
        result.removed += removed;
      }
    }

    const courses = await this.readCourses();
    for (const course of courses.courses) {
      const removed = await this.pruneCalendar({
        ownerId: course.courseId,
        ownerType: 'course',
        cutoff,
      });
      if (removed > 0) {
        result.calendars.push({ ownerType: 'course', ownerId: course.courseId, removed });
        result.removed += removed;
      }
    }

    return result;
  }

  async markAlertSent(ownerId, eventId, alertId, result, now = new Date(), ownerType = 'group') {
    return this.updateAlert(ownerId, eventId, alertId, (alert) => ({
      ...alert,
      status: 'sent',
      sentAt: now.toISOString(),
      failedAt: null,
      error: null,
      whatsAppMessageId: result.messageId ?? null,
    }), ownerType);
  }

  async markAlertFailed(ownerId, eventId, alertId, error, now = new Date(), ownerType = 'group') {
    return this.updateAlert(ownerId, eventId, alertId, (alert) => ({
      ...alert,
      status: 'failed',
      failedAt: now.toISOString(),
      error: error instanceof Error ? error.message : String(error),
    }), ownerType);
  }

  async nextEventsForGroup(groupJid, now = new Date(), limit = 5) {
    const groups = await this.readGroups();
    const group = groups.groups.find((candidate) => candidate.jid === groupJid);
    const groupEvents = (await this.readCalendar(groupJid)).events;
    const courseEvents = group?.courseId
      ? (await this.readCourseCalendar(group.courseId)).events.filter((event) => {
        const targets = event.targetGroupJids ?? [];
        return targets.length === 0 || targets.includes(groupJid);
      })
      : [];

    return [...groupEvents, ...courseEvents]
      .filter((event) => event.status === 'active')
      .filter((event) => Date.parse(event.startsAt) >= now.getTime())
      .sort((left, right) => left.startsAt.localeCompare(right.startsAt))
      .slice(0, limit);
  }

  async eventsForGroupBetween(groupJid, start, end) {
    const groups = await this.readGroups();
    const group = groups.groups.find((candidate) => candidate.jid === groupJid);
    const groupEvents = (await this.readCalendar(groupJid)).events;
    const courseEvents = group?.courseId
      ? (await this.readCourseCalendar(group.courseId)).events.filter((event) => {
        const targets = event.targetGroupJids ?? [];
        return targets.length === 0 || targets.includes(groupJid);
      })
      : [];
    const startMs = start.getTime();
    const endMs = end.getTime();

    return [...groupEvents, ...courseEvents]
      .filter((event) => event.status === 'active')
      .filter((event) => {
        const startsAt = Date.parse(event.startsAt);
        return startsAt >= startMs && startsAt < endMs;
      })
      .sort((left, right) => left.startsAt.localeCompare(right.startsAt));
  }

  async readCalendar(groupJid) {
    return readJson(groupCalendarPath(this.paths, groupJid), EMPTY_CALENDAR);
  }

  async writeCalendar(groupJid, calendar) {
    await writeJson(groupCalendarPath(this.paths, groupJid), calendar);
  }

  async readCourseCalendar(courseId) {
    return readJson(courseCalendarPath(this.paths, courseId), EMPTY_CALENDAR);
  }

  async writeCourseCalendar(courseId, calendar) {
    await writeJson(courseCalendarPath(this.paths, courseId), calendar);
  }

  async readGroups() {
    return readJson(this.paths.groupsPath, { schemaVersion: 1, groups: [] });
  }

  async readCourses() {
    return readJson(`${this.paths.courseRoot}/courses.json`, { schemaVersion: 1, courses: [] });
  }

  async findCourse(courseId) {
    const normalized = String(courseId ?? '').trim().toUpperCase();
    return (await this.readCourses()).courses.find((course) => String(course.courseId).trim().toUpperCase() === normalized) ?? null;
  }

  async updateAlert(ownerId, eventId, alertId, update, ownerType = 'group') {
    const calendar = ownerType === 'course' ? await this.readCourseCalendar(ownerId) : await this.readCalendar(ownerId);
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
    if (ownerType === 'course') {
      await this.writeCourseCalendar(ownerId, calendar);
    } else {
      await this.writeCalendar(ownerId, calendar);
    }
    return event.alerts[index];
  }

  async pruneCalendar({ ownerId, ownerType, cutoff }) {
    const calendar = ownerType === 'course' ? await this.readCourseCalendar(ownerId) : await this.readCalendar(ownerId);
    const before = calendar.events.length;
    calendar.events = calendar.events.filter((event) => Date.parse(event.startsAt) >= cutoff);
    const removed = before - calendar.events.length;

    if (removed > 0) {
      if (ownerType === 'course') {
        await this.writeCourseCalendar(ownerId, calendar);
      } else {
        await this.writeCalendar(ownerId, calendar);
      }
    }

    return removed;
  }
}

function buildPolicyAlert(startsAt, policy, message) {
  return {
    alertId: `alert_${randomUUID()}`,
    sendAt: buildPolicyAlertSendAt(startsAt, policy),
    status: 'pending',
    sentAt: null,
    failedAt: null,
    error: null,
    whatsAppMessageId: null,
    text: message,
    rule: policy.label ?? `${policy.kind}:${policy.time}`,
  };
}
