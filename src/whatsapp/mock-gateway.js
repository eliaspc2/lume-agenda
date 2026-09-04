export class MockWhatsAppGateway {
  constructor() {
    this.sent = [];
    this.presence = [];
    this.read = [];
    this.debugEvents = [];
    this.inboundListeners = new Set();
    this.selfJid = '351000000000@s.whatsapp.net';
    this.connectionState = {
      state: 'mock',
      qr: null,
      qrDataUrl: null,
      lastDisconnectStatusCode: null,
      updatedAt: null,
      authDir: null,
    };
    this.participatingGroups = [];
  }

  async start() {
    this.connectionState = { ...this.connectionState, state: 'open', updatedAt: new Date().toISOString() };
  }

  async stop() {
    this.connectionState = { ...this.connectionState, state: 'stopped', updatedAt: new Date().toISOString() };
  }

  async resetAuth() {
    this.connectionState = { ...this.connectionState, state: 'qr', qr: 'mock-qr', qrDataUrl: 'data:image/png;base64,mock', updatedAt: new Date().toISOString() };
  }

  async sendText(input) {
    const result = {
      kind: 'text',
      messageId: input.messageId ?? `mock_${this.sent.length + 1}`,
      chatJid: input.chatJid,
      acceptedAt: new Date().toISOString(),
      idempotencyKey: input.idempotencyKey,
      text: input.text,
    };
    this.sent.push(result);
    return result;
  }

  async sendImage(input) {
    const result = {
      kind: 'image',
      messageId: input.messageId ?? `mock_img_${this.sent.length + 1}`,
      chatJid: input.chatJid,
      acceptedAt: new Date().toISOString(),
      idempotencyKey: input.idempotencyKey,
      text: input.caption ?? input.text ?? '',
      caption: input.caption ?? input.text ?? '',
      imagePath: input.imagePath ?? null,
      imageUrl: input.imageUrl ?? null,
      mimetype: input.mimetype ?? null,
    };
    this.sent.push(result);
    return result;
  }

  async markRead(key) {
    if (key?.id && key?.remoteJid) {
      this.read.push(key);
    }
  }

  async setOnline() {
    this.presence.push({ chatJid: null, type: 'available' });
  }

  async setOffline() {
    this.presence.push({ chatJid: null, type: 'unavailable' });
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

  async listParticipatingGroups() {
    return [...this.participatingGroups];
  }

  getConnectionState() {
    return this.connectionState;
  }
}
