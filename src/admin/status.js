import { sameJid } from '../assistant/policy.js';
import { verifiedCodexModels } from '../assistant/codex-llm.js';
import { buildEventLabel, extractUnitCode, loadCourseUnits } from '../calendar/alert-text.js';

export async function buildStatus(app, { now = new Date() } = {}) {
  const groups = await app.groupStore.listGroups();
  const courses = await app.courseStore.listCourses();
  const courseNames = new Map(courses.map((course) => [course.courseId, course.name]));
  const authorized = new Set(app.config.settings.assistant.authorizedGroupJids ?? []);
  const activityEntries = app.activityLog?.list() ?? [];
  const adminNames = await resolveAdminNames(app, app.config.adminJids);
  const weeklyAgenda = await buildWeeklyAgenda(app, groups, courses, now);
  const groupStatuses = await Promise.all(groups.map(async (group) => {
    const groupCalendar = await app.calendarStore.readCalendar(group.jid);
    const groupCalendarEventCount = (groupCalendar.events ?? [])
      .filter((event) => event.status !== 'cancelled').length;

    return {
      ...group,
      courseName: group.courseId ? courseNames.get(group.courseId) ?? null : null,
      groupCalendarEventCount,
      hasGroupCalendar: groupCalendarEventCount > 0,
      authorized: authorized.size === 0 ? group.enabled !== false : authorized.has(group.jid),
    };
  }));

  return {
    now: new Date().toISOString(),
    root: app.config.paths.root,
    whatsapp: {
      enabled: app.config.settings.whatsapp.enabled,
      connected: Boolean(app.whatsappGateway.socket),
      selfJids: await app.whatsappGateway.getSelfJids(),
      logEventCount: activityEntries.length,
      logFilePath: app.activityLog?.filePath ?? null,
      connection: app.whatsappGateway.getConnectionState?.() ?? null,
    },
    assistant: {
      llmEnabled: app.llm.enabled,
      model: app.llm.model ?? null,
      reasoningEffort: app.llm.reasoningEffort ?? null,
      models: await verifiedCodexModels(app.llm),
      nameTags: app.config.settings.assistant.nameTags,
    },
    admin: {
      jids: app.config.adminJids,
      entries: app.config.adminJids.map((jid) => ({
        jid,
        name: adminNames.get(jid) ?? null,
      })),
    },
    courses,
    groups: groupStatuses,
    weeklyAgenda,
  };
}

export async function buildWeeklyAgenda(app, groups, courses, now = new Date()) {
  const { startDate, endDate } = currentWeekDates(now);
  const courseById = new Map(courses.map((course) => [course.courseId, course]));
  const courseUnits = await loadCourseUnits(app.config.paths);
  const events = new Map();

  for (const group of groups.filter((candidate) => candidate.enabled !== false)) {
    const groupCalendar = await app.calendarStore.readCalendar(group.jid);
    const courseCalendar = group.courseId
      ? await app.calendarStore.readCourseCalendar(group.courseId)
      : { events: [] };
    const groupEvents = [
      ...(groupCalendar.events ?? []),
      ...(courseCalendar.events ?? []).filter((event) => {
        const targets = event.targetGroupJids ?? [];
        return targets.length === 0 || targets.includes(group.jid);
      }),
    ];

    for (const event of groupEvents) {
      if (event.status !== 'active') continue;
      const date = localDate(event.startsAt);
      if (date < startDate || date > endDate) continue;

      const key = event.eventId ?? `${event.startsAt}:${event.courseId ?? group.jid}:${event.title}`;
      const course = event.courseId ? courseById.get(event.courseId) : null;
      const unitConfig = courseUnits.courses?.[event.courseId] ?? {};
      const isVideoconference = /^\s*(?:VC|CV)\d+\b/iu.test(event.title);
      const meetUrl = event.metadata?.meetUrl ?? (isVideoconference
        ? unitConfig.meetUrlsByUnit?.[extractUnitCode(event.title)] ?? unitConfig.meetUrl
        : null);
      const durationMinutes = event.metadata?.durationMinutes
        ?? (/^\s*(?:VC|CV)\d+\b/iu.test(event.title) ? 60 : null);
      const endsAt = Number.isFinite(durationMinutes) && durationMinutes > 0
        ? new Date(Date.parse(event.startsAt) + durationMinutes * 60_000).toISOString()
        : null;
      const existing = events.get(key) ?? {
        eventId: event.eventId ?? null,
        startsAt: event.startsAt,
        endsAt,
        meetUrl: typeof meetUrl === 'string' && /^https?:\/\//iu.test(meetUrl) ? meetUrl : null,
        date,
        title: event.title,
        label: event.courseId
          ? buildEventLabel({ courseId: event.courseId, title: event.title, course: courseUnits.courses?.[event.courseId] ?? {} })
          : event.title,
        groupNames: [],
      };
      if (!existing.groupNames.includes(group.name)) existing.groupNames.push(group.name);
      events.set(key, existing);
    }
  }

  return {
    startDate,
    endDate,
    events: [...events.values()]
      .sort((left, right) => left.startsAt.localeCompare(right.startsAt))
      .map((event) => ({ ...event, groupNames: event.groupNames.sort((left, right) => left.localeCompare(right)) })),
  };
}

function currentWeekDates(now) {
  const today = localDate(now);
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay() || 7;
  const monday = new Date(`${today}T12:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() - weekday + 1);
  const sunday = new Date(monday);
  sunday.setUTCDate(sunday.getUTCDate() + 6);
  return {
    startDate: monday.toISOString().slice(0, 10),
    endDate: sunday.toISOString().slice(0, 10),
  };
}

function localDate(value) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Lisbon',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value));
}

async function resolveAdminNames(app, adminJids) {
  const names = new Map();
  const history = await app.messageHistoryStore?.read?.();
  for (const message of history?.messages ?? []) {
    const pushName = message.metadata?.pushName;
    if (!pushName) {
      continue;
    }

    for (const jid of adminJids) {
      if (sameJid(message.participantJid, jid) || sameJid(message.chatJid, jid)) {
        names.set(jid, pushName);
      }
    }
  }
  return names;
}
