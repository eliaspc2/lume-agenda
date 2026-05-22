import { sameJid } from '../assistant/policy.js';

export async function buildStatus(app) {
  const groups = await app.groupStore.listGroups();
  const courses = await app.courseStore.listCourses();
  const courseNames = new Map(courses.map((course) => [course.courseId, course.name]));
  const authorized = new Set(app.config.settings.assistant.authorizedGroupJids ?? []);
  const activityEntries = app.activityLog?.list() ?? [];
  const adminNames = await resolveAdminNames(app, app.config.adminJids);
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
  };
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
