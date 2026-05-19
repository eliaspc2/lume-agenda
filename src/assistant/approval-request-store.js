import { randomUUID } from 'node:crypto';

import { readJson, writeJson } from '../storage/json-store.js';

const EMPTY_STORE = {
  schemaVersion: 1,
  requests: [],
};

export class ApprovalRequestStore {
  constructor({ paths, nowProvider = () => new Date() }) {
    this.filePath = `${paths.runtimeRoot}/approval-requests.json`;
    this.nowProvider = nowProvider;
  }

  async create(input) {
    const store = await this.read();
    const request = {
      requestId: shortId(),
      status: 'pending',
      createdAt: this.nowProvider().toISOString(),
      approvedAt: null,
      approvedBy: null,
      sourceChatJid: input.sourceChatJid,
      groupJid: input.groupJid,
      groupName: input.groupName,
      participantJid: input.participantJid ?? null,
      pushName: input.pushName ?? null,
      messageId: input.messageId ?? null,
      text: input.text,
      scope: input.scope ?? 'lume-agenda',
      adminNotifiedAt: null,
      approvalText: null,
    };
    store.requests.unshift(request);
    await this.write(store);
    return request;
  }

  async markAdminNotified(requestId) {
    return this.update(requestId, (request) => ({
      ...request,
      adminNotifiedAt: this.nowProvider().toISOString(),
    }));
  }

  async approve(requestId, { approvedBy, approvalText }) {
    return this.update(requestId, (request) => {
      if (request.status !== 'pending') {
        return request;
      }
      return {
        ...request,
        status: 'approved',
        approvedAt: this.nowProvider().toISOString(),
        approvedBy,
        approvalText,
      };
    });
  }

  async find(requestId) {
    const store = await this.read();
    return store.requests.find((request) => sameRequestId(request.requestId, requestId)) ?? null;
  }

  async read() {
    return readJson(this.filePath, EMPTY_STORE);
  }

  async write(store) {
    await writeJson(this.filePath, store);
  }

  async update(requestId, updater) {
    const store = await this.read();
    const index = store.requests.findIndex((request) => sameRequestId(request.requestId, requestId));
    if (index < 0) {
      return null;
    }
    store.requests[index] = updater(store.requests[index]);
    await this.write(store);
    return store.requests[index];
  }
}

export function parseApprovalCommand(text) {
  const normalized = String(text ?? '').trim();
  const match = normalized.match(/\b(?:aprovar|aprovo|aprovado|autorizar|autorizo)\s+([a-z0-9-]{6,})\b/iu);
  return match?.[1]?.toLowerCase() ?? null;
}

export function isEditRequest(text) {
  const normalized = normalize(text);
  const hasEditVerb = /\b(altera|alterar|muda|mudar|edita|editar|corrige|corrigir|adiciona|adicionar|remove|remover|apaga|apagar|cria|criar|troca|trocar|atualiza|actualiza|atualizar|actualizar)\b/u.test(normalized);
  const hasTarget = /\b(calendario|agenda|aula|aulas|evento|eventos|alerta|alertas|ficheiro|ficheiros|config|configuracao|prompt|pasta|lume agenda|lume-agenda)\b/u.test(normalized);
  return hasEditVerb && hasTarget;
}

function sameRequestId(left, right) {
  return String(left ?? '').toLowerCase() === String(right ?? '').toLowerCase();
}

function shortId() {
  return randomUUID().replace(/-/gu, '').slice(0, 8);
}

function normalize(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}@_-]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}
