import {
  buildAdminFallbackReply,
  buildGeneralGroupReply,
  buildAdminStatusReply,
  buildNoEventsReply,
  detectAgendaWindow,
  formatEventLine,
  isAgendaRequest,
} from './response-style.js';

export class AssistantResponder {
  constructor({ config, groupStore, calendarStore }) {
    this.config = config;
    this.groupStore = groupStore;
    this.calendarStore = calendarStore;
  }

  async buildReply(message) {
    if (!message.groupJid) {
      return this.buildAdminReply(message);
    }

    return this.buildGroupReply(message);
  }

  async buildAdminReply(message) {
    const text = message.text.trim().toLowerCase();

    if (text.includes('status')) {
      const groups = await this.groupStore.listGroups();
      return buildAdminStatusReply(groups.length);
    }

    if (text.includes('grupos')) {
      const groups = await this.groupStore.listGroups();
      return groups.length
        ? groups.map((group) => `${group.name}: ${group.jid}`).join('\n')
        : 'Ainda nao ha grupos configurados.';
    }

    if (isAgendaRequest(message.text)) {
      return this.buildAdminAgendaReply(message);
    }

    return buildAdminFallbackReply();
  }

  async buildAdminAgendaReply(message) {
    const groups = (await this.groupStore.listGroups()).filter((group) => group.enabled !== false);
    const window = detectAgendaWindow(message.text, new Date());
    const lines = [];

    for (const group of groups) {
      const events = await this.calendarStore.nextEventsForGroup(group.jid, window.start, 20);
      const selected = events.filter((event) => {
        const time = Date.parse(event.startsAt);
        return time >= window.start.getTime() && time < window.end.getTime();
      });

      if (selected.length > 0) {
        lines.push(`${group.name}:`);
        lines.push(...selected.map(formatEventLine));
      }
    }

    if (lines.length === 0) {
      return `Nao encontrei aulas para ${window.label}. Pequena vitoria logistica.`;
    }

    return [`Aulas de ${window.label}:`, ...lines].join('\n');
  }

  async buildGroupReply(message) {
    const group = await this.groupStore.findGroup(message.groupJid);
    if (!group || group.enabled === false) {
      return null;
    }

    if (!isAgendaRequest(message.text)) {
      return buildGeneralGroupReply(group.name);
    }

    const events = await this.calendarStore.nextEventsForGroup(
      message.groupJid,
      new Date(),
      this.config.settings.assistant.maxGroupEvents,
    );
    if (events.length === 0) {
      return buildNoEventsReply(group.name);
    }

    return [
      `Proximos eventos de ${group.name}:`,
      ...events.map(formatEventLine),
    ].join('\n');
  }
}
