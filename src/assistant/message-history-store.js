import { readJson, updateJson } from '../storage/json-store.js';

const EMPTY_HISTORY = {
  schemaVersion: 1,
  messages: [],
};

export class MessageHistoryStore {
  constructor({ paths, settings = {} }) {
    this.path = `${paths.runtimeRoot}/message-history.json`;
    this.maxStoredMessages = settings.maxStoredMessages ?? 1000;
    this.maxContextMessages = settings.maxContextMessages ?? 50;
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

  async contextForChat(chatJid) {
    const history = await this.read();
    const messages = history.messages
      .filter((message) => message.chatJid === chatJid)
      .sort((left, right) => left.timestamp.localeCompare(right.timestamp));
    const selected = messages.slice(-this.maxContextMessages);

    return selected.map(formatMessageForPaste).join('\n');
  }

  async read() {
    return readJson(this.path, EMPTY_HISTORY);
  }
}

function formatMessageForPaste(message) {
  const who = message.direction === 'outbound' ? 'Lume' : message.participantJid ?? message.chatJid;
  return `[${message.timestamp}] ${who}: ${message.text}`;
}
