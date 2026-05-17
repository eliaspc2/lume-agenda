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
      return `Lume Agenda ativo. Grupos configurados: ${groups.length}.`;
    }

    if (text.includes('grupos')) {
      const groups = await this.groupStore.listGroups();
      return groups.length
        ? groups.map((group) => `${group.name}: ${group.jid}`).join('\n')
        : 'Ainda nao ha grupos configurados.';
    }

    return 'Admin reconhecido. Posso consultar status, grupos e agenda. A gestao completa fica por Codex.';
  }

  async buildGroupReply(message) {
    const group = await this.groupStore.findGroup(message.groupJid);
    if (!group || group.enabled === false) {
      return null;
    }

    const events = await this.calendarStore.nextEventsForGroup(
      message.groupJid,
      new Date(),
      this.config.settings.assistant.maxGroupEvents,
    );
    if (events.length === 0) {
      return 'Nao tenho proximos eventos registados para este grupo.';
    }

    return [
      `Proximos eventos de ${group.name}:`,
      ...events.map((event) => `- ${formatPtDate(event.startsAt)}: ${event.title}`),
    ].join('\n');
  }
}

function formatPtDate(value) {
  return new Date(value).toLocaleString('pt-PT', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Europe/Lisbon',
  });
}
