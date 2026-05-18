export class MockWhatsAppGateway {
  constructor() {
    this.sent = [];
    this.presence = [];
    this.debugEvents = [];
    this.inboundListeners = new Set();
    this.selfJid = '351000000000@s.whatsapp.net';
  }

  async start() {}

  async stop() {}

  async sendText(input) {
    const result = {
      messageId: input.messageId ?? `mock_${this.sent.length + 1}`,
      chatJid: input.chatJid,
      acceptedAt: new Date().toISOString(),
      idempotencyKey: input.idempotencyKey,
      text: input.text,
    };
    this.sent.push(result);
    return result;
  }

  async startTyping(chatJid) {
    this.presence.push({ chatJid, type: 'composing' });
  }

  async stopTyping(chatJid) {
    this.presence.push({ chatJid, type: 'paused' });
  }

  subscribeInbound(listener) {
    this.inboundListeners.add(listener);
    return () => this.inboundListeners.delete(listener);
  }

  async emitInbound(message) {
    this.debugEvents.push({
      receivedAt: new Date().toISOString(),
      type: 'mock.inbound',
      raw: message,
    });
    for (const listener of this.inboundListeners) {
      await listener(message);
    }
  }

  getDebugEvents() {
    return [...this.debugEvents].reverse();
  }

  async getSelfJids() {
    return [this.selfJid];
  }
}
