import { readJson, updateJson } from '../storage/json-store.js';

const EMPTY_HISTORY = {
  schemaVersion: 1,
  messages: [],
};

export class MessageHistoryStore {
  constructor({ paths, settings = {} }) {
    this.path = `${paths.runtimeRoot}/message-history.json`;
    this.maxStoredMessages = settings.maxStoredMessages ?? 1000;
    this.contextHours = settings.contextHours ?? 24;
    this.minFallbackMessages = settings.minFallbackMessages ?? 50;
  }

  async record(input) {
    await updateJson(this.path, EMPTY_HISTORY, (history) => {
      history.messages.push({
        direction: input.direction,
        chatJid: input.chatJid,
        participantJid: input.participantJid ?? null,
        messageId: input.messageId ?? null,
        text: input.text,
        timestamp: input.timestamp ?? new Date().toISOString(),
        metadata: input.metadata ?? {},
      });
      history.messages = history.messages
        .filter((message) => message.chatJid && message.text)
        .sort((left, right) => left.timestamp.localeCompare(right.timestamp))
        .slice(-this.maxStoredMessages);
      return history;
    });
  }

  async contextForChat(chatJid, now = new Date()) {
    const history = await this.read();
    const messages = history.messages
      .filter((message) => message.chatJid === chatJid)
      .sort((left, right) => left.timestamp.localeCompare(right.timestamp));
    const cutoff = now.getTime() - this.contextHours * 60 * 60 * 1000;
    const recent = messages.filter((message) => Date.parse(message.timestamp) >= cutoff);
    const selected = recent.length > 0 ? recent : messages.slice(-this.minFallbackMessages);

    if (selected.length === 0) return '';
    return [
      `Hoje é ${formatLisbonTimestamp(now)} (Europe/Lisbon).`,
      recent.length > 0
        ? 'Histórico das últimas 24 horas. Cada mensagem indica a sua data; hoje/amanhã/ontem em mensagens antigas referem-se a essa data, não à data atual.'
        : 'Histórico antigo: não há mensagens nas últimas 24 horas. Cada mensagem indica a sua data; hoje/amanhã/ontem referem-se à data dessa mensagem, não à data atual.',
      ...selected.map(formatMessageForPaste),
    ].join('\n');
  }

  async read() {
    return readJson(this.path, EMPTY_HISTORY);
  }
}

function formatMessageForPaste(message) {
  const who = message.direction === 'outbound' ? 'Lume' : message.participantJid ?? message.chatJid;
  return `[Mensagem de ${formatLisbonTimestamp(new Date(message.timestamp))} (Europe/Lisbon)] ${who}: ${message.text}`;
}

function formatLisbonTimestamp(date) {
  return date.toLocaleString('pt-PT', { timeZone: 'Europe/Lisbon' });
}
