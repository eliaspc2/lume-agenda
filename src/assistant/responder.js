import { readFile } from 'node:fs/promises';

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
  constructor({ config, groupStore, calendarStore, llm = null, messageHistoryStore = null }) {
    this.config = config;
    this.groupStore = groupStore;
    this.calendarStore = calendarStore;
    this.llm = llm;
    this.messageHistoryStore = messageHistoryStore;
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

    return await this.buildLlmReply(message, { scope: 'admin' }) ?? buildAdminFallbackReply();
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
      return await this.buildLlmReply(message, { scope: 'group', group }) ?? buildGeneralGroupReply(group.name);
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

  async buildLlmReply(message, { scope, group = null }) {
    if (!this.llm?.enabled) {
      return null;
    }

    const prompt = await this.buildLlmPrompt(message, { scope, group });
    return this.llm.generate(prompt);
  }

  async buildLlmPrompt(message, { scope, group }) {
    const groups = (await this.groupStore.listGroups()).filter((candidate) => candidate.enabled !== false);
    const contextLines = [
      'Tu és o Lume, assistente WhatsApp local de agendas.',
      'Responde em Português de Portugal, de forma curta, útil e natural.',
      'Podes usar humor leve, mas sem exagerar.',
      'Não inventes datas, grupos, eventos, links, permissões nem ações executadas.',
      'Se o utilizador pedir alterações de calendário, explica que o Codex gere isso por trás e pede os dados exatos.',
      'Se o pedido for agenda/aulas/eventos, usa apenas o contexto abaixo.',
      `Data atual: ${new Date().toLocaleString('pt-PT', { timeZone: 'Europe/Lisbon' })}`,
      `Âmbito: ${scope}`,
    ];

    if (group) {
      contextLines.push(`Grupo atual: ${group.name} (${group.jid})`);
      contextLines.push(await this.buildScopedFileContext({ scope, group }));
      contextLines.push('Próximos eventos deste grupo:');
      const events = await this.calendarStore.nextEventsForGroup(group.jid, new Date(), 10);
      contextLines.push(...(events.length ? events.map(formatEventLine) : ['- sem eventos futuros registados']));
    } else {
      contextLines.push(await this.buildScopedFileContext({ scope, group }));
      contextLines.push('Grupos configurados e próximos eventos:');
      for (const configuredGroup of groups) {
        contextLines.push(`${configuredGroup.name}:`);
        const events = await this.calendarStore.nextEventsForGroup(configuredGroup.jid, new Date(), 5);
        contextLines.push(...(events.length ? events.map(formatEventLine) : ['- sem eventos futuros registados']));
      }
    }

    const pasteContext = await this.messageHistoryStore?.contextForChat(message.chatJid);
    contextLines.push('Paste do contexto recente do chat:');
    contextLines.push(pasteContext?.trim() ? pasteContext : '(sem historico local ainda)');

    return [
      contextLines.join('\n'),
      '',
      `Mensagem recebida: ${message.text}`,
      '',
      'Responde apenas com a mensagem final a enviar no WhatsApp.',
    ].join('\n');
  }

  async buildScopedFileContext({ scope, group }) {
    if (!this.config.paths) {
      return '';
    }

    if (scope === 'admin') {
      const files = [
        ['Instruções de estilo', `${this.config.paths.configRoot}/response-style.md`],
        ['Guia de alertas', `${this.config.paths.root}/docs/alert-style-guide.md`],
        ['Grupos', this.config.paths.groupsPath],
        ['Cursos', `${this.config.paths.courseRoot}/courses.json`],
        ['Equivalências UC/UFCD', `${this.config.paths.courseRoot}/course-units.json`],
        ['Calendário EFA', `${this.config.paths.courseRoot}/EFA/calendar.json`],
        ['Calendário CET', `${this.config.paths.courseRoot}/CET/calendar.json`],
      ];
      const groups = await this.groupStore.listGroups();
      for (const configuredGroup of groups.filter((candidate) => !candidate.courseId)) {
        files.push([
          `Calendário do grupo ${configuredGroup.name}`,
          `${this.config.paths.groupRoot}/${configuredGroup.jid}/calendar.json`,
        ]);
      }
      return this.readContextFiles(files);
    }

    const files = [
      ['Instruções de estilo', `${this.config.paths.configRoot}/response-style.md`],
      ['Guia de alertas', `${this.config.paths.root}/docs/alert-style-guide.md`],
      [`Prompt do grupo ${group.name}`, `${this.config.paths.groupRoot}/${group.jid}/prompt.md`],
      [`Calendário próprio do grupo ${group.name}`, `${this.config.paths.groupRoot}/${group.jid}/calendar.json`],
    ];
    const inlineBlocks = [
      `--- Grupo atual ---\n${JSON.stringify(group, null, 2)}`,
    ];

    if (group.courseId) {
      files.push(
        [`Calendário do curso ${group.courseId}`, `${this.config.paths.courseRoot}/${group.courseId}/calendar.json`],
      );
      const courses = await readOptionalJson(`${this.config.paths.courseRoot}/courses.json`);
      const course = courses?.courses?.find((candidate) => candidate.courseId === group.courseId);
      if (course) {
        inlineBlocks.push(`--- Curso ${group.courseId} ---\n${JSON.stringify(course, null, 2)}`);
      }

      const courseUnits = await readOptionalJson(`${this.config.paths.courseRoot}/course-units.json`);
      const units = courseUnits?.courses?.[group.courseId];
      if (units) {
        inlineBlocks.push(`--- Equivalências ${group.courseId} ---\n${JSON.stringify(units, null, 2)}`);
      }
    }

    const fileContext = await this.readContextFiles(files);
    return [fileContext, ...inlineBlocks].filter(Boolean).join('\n\n');
  }

  async readContextFiles(files) {
    const blocks = [];
    for (const [label, path] of files) {
      const content = await readOptionalText(path);
      if (content) {
        blocks.push(`--- ${label} (${path}) ---\n${content}`);
      }
    }

    return blocks.length ? `Contexto de ficheiros permitido:\n${blocks.join('\n\n')}` : '';
  }
}

async function readOptionalText(path) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return '';
    }
    throw error;
  }
}

async function readOptionalJson(path) {
  const content = await readOptionalText(path);
  return content ? JSON.parse(content) : null;
}
