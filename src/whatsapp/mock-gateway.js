export class MockWhatsAppGateway {
  constructor() {
    this.sent = [];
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

  subscribeInbound(listener) {
    this.inboundListeners.add(listener);
    return () => this.inboundListeners.delete(listener);
  }

  async emitInbound(message) {
    for (const listener of this.inboundListeners) {
      await listener(message);
    }
  }

  async getSelfJids() {
    return [this.selfJid];
  }
}
