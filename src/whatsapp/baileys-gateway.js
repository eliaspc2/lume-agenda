import {
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeWASocket,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import { createHash } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import QRCode from 'qrcode';

export class BaileysGateway {
  constructor({ authDir, logger = console, connectionStallTimeoutMs = 60000, watchdogIntervalMs = 10000 }) {
    this.authDir = authDir;
    this.logger = logger;
    this.inboundListeners = new Set();
    this.socket = null;
    this.selfJids = [];
    this.started = false;
    this.debugEvents = [];
    this.maxDebugEvents = 100;
    this.connectionState = 'idle';
    this.lastQr = null;
    this.lastQrDataUrl = null;
    this.lastDisconnectStatusCode = null;
    this.lastUpdatedAt = null;
    this.connectionStallTimeoutMs = connectionStallTimeoutMs;
    this.watchdogIntervalMs = watchdogIntervalMs;
    this.watchdogTimer = null;
    this.reconnectTimer = null;
    this.connectGeneration = 0;
  }

  async start() {
    if (this.started) {
      return;
    }

    this.started = true;
    this.startWatchdog();
    await this.connect();
  }

  async stop() {
    this.started = false;
    this.connectGeneration += 1;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    clearInterval(this.watchdogTimer);
    this.watchdogTimer = null;
    this.socket?.end?.();
    this.socket = null;
    this.connectionState = 'stopped';
    this.lastUpdatedAt = new Date().toISOString();
  }

  async resetAuth() {
    await this.stop();
    await rm(this.authDir, { recursive: true, force: true });
    this.selfJids = [];
    this.lastQr = null;
    this.lastQrDataUrl = null;
    this.lastDisconnectStatusCode = null;
    this.connectionState = 'auth_reset';
    this.lastUpdatedAt = new Date().toISOString();
    await this.start();
  }

  async sendText(input) {
    if (!this.socket) {
      throw new Error('WhatsApp socket is not connected.');
    }

    const messageId = resolveMessageId(input);
    const result = await this.socket.sendMessage(
      input.chatJid,
      { text: input.text },
      messageId ? { messageId } : undefined,
    );

    return {
      messageId: result?.key?.id ?? messageId ?? `wa_${Date.now()}`,
      chatJid: input.chatJid,
      acceptedAt: new Date().toISOString(),
      idempotencyKey: input.idempotencyKey,
    };
  }

  async sendImage(input) {
    if (!this.socket) {
      throw new Error('WhatsApp socket is not connected.');
    }

    const image = input.imageUrl ? { url: input.imageUrl } : await readFile(input.imagePath);
    const messageId = resolveMessageId(input);
    const result = await this.socket.sendMessage(
      input.chatJid,
      {
        image,
        caption: input.caption ?? input.text ?? '',
        mimetype: input.mimetype ?? guessImageMimeType(input.imagePath ?? input.imageUrl),
      },
      messageId ? { messageId } : undefined,
    );

    return {
      messageId: result?.key?.id ?? messageId ?? `wa_img_${Date.now()}`,
      chatJid: input.chatJid,
      acceptedAt: new Date().toISOString(),
      idempotencyKey: input.idempotencyKey,
      imagePath: input.imagePath ?? null,
      imageUrl: input.imageUrl ?? null,
      caption: input.caption ?? input.text ?? '',
    };
  }

  async markRead(key) {
    if (!this.socket?.readMessages || !key?.id || !key?.remoteJid) {
      return;
    }

    await this.socket.readMessages([key]);
  }

  async setOnline() {
    await this.sendPresence('available');
  }

  async setOffline() {
    await this.sendPresence('unavailable');
  }

  async startTyping(chatJid) {
    await this.sendPresence('composing', chatJid);
  }

  async stopTyping(chatJid) {
    await this.sendPresence('paused', chatJid);
  }

  async sendPresence(type, chatJid = undefined) {
    if (!this.socket?.sendPresenceUpdate) {
      return;
    }

    if (!chatJid && type !== 'available' && type !== 'unavailable') {
      return;
    }

    await this.socket.sendPresenceUpdate(type, chatJid);
  }

  subscribeInbound(listener) {
    this.inboundListeners.add(listener);
    return () => this.inboundListeners.delete(listener);
  }

  async getSelfJids() {
    return this.selfJids;
  }

  async listParticipatingGroups() {
    if (!this.socket?.groupFetchAllParticipating) {
      return [];
    }

    const groups = await this.socket.groupFetchAllParticipating();
    return Object.values(groups ?? {}).map((group) => ({
      jid: normaliseJid(group.id),
      name: String(group.subject ?? group.id ?? '').trim(),
    })).filter((group) => group.jid && group.name);
  }

  getConnectionState() {
    return {
      state: this.connectionState,
      qr: this.lastQr,
      qrDataUrl: this.lastQrDataUrl,
      lastDisconnectStatusCode: this.lastDisconnectStatusCode,
      updatedAt: this.lastUpdatedAt,
      authDir: this.authDir,
    };
  }

  async connect() {
    if (!this.started) {
      return;
    }

    const generation = ++this.connectGeneration;
    this.connectionState = 'connecting';
    this.lastUpdatedAt = new Date().toISOString();
    const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
    const { version } = await fetchLatestBaileysVersion();
    if (!this.started || generation !== this.connectGeneration) {
      return;
    }
    const socket = makeWASocket({
      auth: state,
      version,
      printQRInTerminal: false,
      browser: ['Lume Agenda', 'Chrome', '1.0.0'],
      markOnlineOnConnect: false,
    });
    this.socket = socket;

    socket.ev.on('creds.update', saveCreds);
    socket.ev.on('connection.update', async (update) => {
      if (update.qr) {
        this.lastQr = update.qr;
        this.lastQrDataUrl = await QRCode.toDataURL(update.qr);
        this.connectionState = 'qr';
        this.lastUpdatedAt = new Date().toISOString();
        this.logger.info(await QRCode.toString(update.qr, { type: 'terminal', small: true }));
      }

      if (update.connection === 'open') {
        this.selfJids = [socket.user?.id, socket.user?.lid].filter(Boolean).map(normaliseJid);
        this.lastQr = null;
        this.lastQrDataUrl = null;
        this.lastDisconnectStatusCode = null;
        this.connectionState = 'open';
        this.lastUpdatedAt = new Date().toISOString();
        this.logger.info('[whatsapp] open');
      }

      if (update.connection === 'close') {
        if (this.socket !== socket) {
          return;
        }
        const statusCode = update.lastDisconnect?.error?.output?.statusCode;
        const shouldReconnect = this.started && statusCode !== DisconnectReason.loggedOut;
        this.lastDisconnectStatusCode = statusCode ?? null;
        this.connectionState = statusCode === DisconnectReason.loggedOut ? 'logged_out' : 'closed';
        this.lastUpdatedAt = new Date().toISOString();
        this.logger.warn('[whatsapp] closed', { statusCode, shouldReconnect });

        if (shouldReconnect) {
          this.scheduleReconnect();
        }
      }
    });

    socket.ev.on('messages.upsert', ({ messages, type }) => {
      if (type !== 'notify') {
        return;
      }
      for (const raw of messages) {
        this.recordDebugEvent('messages.upsert', raw);
        const normalized = normalizeInbound(raw);
        if (!normalized || normalized.fromMe) {
          continue;
        }

        for (const listener of this.inboundListeners) {
          void listener(normalized);
        }
      }
    });
  }

  startWatchdog() {
    if (this.watchdogTimer) {
      return;
    }

    this.watchdogTimer = setInterval(() => {
      if (!this.started || this.connectionState !== 'connecting' || !this.lastUpdatedAt) {
        return;
      }

      const ageMs = Date.now() - Date.parse(this.lastUpdatedAt);
      if (ageMs < this.connectionStallTimeoutMs) {
        return;
      }

      const stalledSocket = this.socket;
      this.logger.warn('[whatsapp] connection stalled; forcing reconnect', { ageMs });
      this.connectGeneration += 1;
      this.socket = null;
      stalledSocket?.end?.();
      this.connectionState = 'closed';
      this.lastUpdatedAt = new Date().toISOString();
      this.scheduleReconnect();
    }, this.watchdogIntervalMs);

    this.watchdogTimer.unref?.();
  }

  scheduleReconnect() {
    if (!this.started || this.reconnectTimer) {
      return;
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.started) {
        return;
      }

      void this.connect().catch((error) => {
        this.logger.error('[whatsapp] reconnect failed', error);
        this.scheduleReconnect();
      });
    }, 5000);

    this.reconnectTimer.unref?.();
  }

  getDebugEvents() {
    return [...this.debugEvents].reverse();
  }

  recordDebugEvent(type, raw) {
    this.debugEvents.push({
      receivedAt: new Date().toISOString(),
      type,
      raw: toDebugJson(raw),
    });
    if (this.debugEvents.length > this.maxDebugEvents) {
      this.debugEvents.splice(0, this.debugEvents.length - this.maxDebugEvents);
    }
  }
}

function normalizeInbound(raw) {
  const message = unwrapMessage(raw.message);
  const text = message?.conversation ?? message?.extendedTextMessage?.text ?? imageOrVideoCaption(message);
  const chatJid = raw.key?.remoteJid;
  const messageId = raw.key?.id;

  if (!chatJid || !messageId || !text) {
    return null;
  }

  const isGroup = chatJid.endsWith('@g.us');
  const contextInfo = message?.extendedTextMessage?.contextInfo
    ?? message?.imageMessage?.contextInfo
    ?? message?.videoMessage?.contextInfo
    ?? {};

  return {
    messageId,
    key: raw.key,
    chatJid: normaliseJid(chatJid),
    participantJid: normaliseJid(raw.key?.participant ?? chatJid),
    groupJid: isGroup ? normaliseJid(chatJid) : undefined,
    fromMe: raw.key?.fromMe === true,
    text,
    timestamp: new Date(Number(raw.messageTimestamp ?? Date.now() / 1000) * 1000).toISOString(),
    pushName: raw.pushName,
    mentionedJids: (contextInfo.mentionedJid ?? []).map(normaliseJid),
    quotedMessageId: contextInfo.stanzaId,
    quotedParticipantJid: contextInfo.participant ? normaliseJid(contextInfo.participant) : undefined,
  };
}

function unwrapMessage(message) {
  return message?.ephemeralMessage?.message
    ?? message?.viewOnceMessage?.message
    ?? message?.viewOnceMessageV2?.message
    ?? message?.documentWithCaptionMessage?.message
    ?? message;
}

function imageOrVideoCaption(message) {
  return message?.imageMessage?.caption ?? message?.videoMessage?.caption ?? null;
}

export function normaliseJid(value) {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) {
    return '';
  }

  const at = trimmed.indexOf('@');
  if (at < 0) {
    return trimmed;
  }

  return `${trimmed.slice(0, at).replace(/:\d+$/u, '')}@${trimmed.slice(at + 1).toLowerCase()}`;
}

function toDebugJson(value) {
  return JSON.parse(JSON.stringify(value, (_key, item) => {
    if (Buffer.isBuffer(item)) {
      return { type: 'Buffer', length: item.length };
    }
    if (item instanceof Uint8Array) {
      return { type: item.constructor.name, length: item.length };
    }
    return item;
  }));
}

function guessImageMimeType(value) {
  const lower = String(value ?? '').toLowerCase();
  if (lower.endsWith('.png')) {
    return 'image/png';
  }
  if (lower.endsWith('.webp')) {
    return 'image/webp';
  }
  if (lower.endsWith('.gif')) {
    return 'image/gif';
  }
  return 'image/jpeg';
}

function resolveMessageId(input) {
  if (input.messageId) {
    return input.messageId;
  }
  if (!input.idempotencyKey) {
    return null;
  }

  return `3EB0${createHash('sha256').update(String(input.idempotencyKey)).digest('hex').slice(0, 36).toUpperCase()}`;
}
