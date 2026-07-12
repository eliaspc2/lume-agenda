import { readJson, writeJson } from '../storage/json-store.js';

const EMPTY_MEMORY = {
  schemaVersion: 1,
  groupCounters: {},
  people: {},
  reviewBatches: [],
};

const DEFAULT_SETTINGS = {
  enabled: false,
  batchSize: 100,
  maxNotesPerPerson: 20,
};

export class RelationshipMemoryStore {
  constructor({ paths, settings = {}, nowProvider = () => new Date() }) {
    this.filePath = `${paths.runtimeRoot}/relationship-memory.json`;
    this.settings = { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
    this.enabled = this.settings.enabled === true;
    this.nowProvider = nowProvider;
  }

  async observeGroupMessage(message) {
    if (!this.enabled || !message.groupJid || !message.participantJid || !message.text) {
      return null;
    }

    const memory = await this.read();
    const now = this.nowProvider().toISOString();
    const person = memory.people[message.participantJid] ?? {
      participantJid: message.participantJid,
      displayNames: [],
      messageCount: 0,
      lastSeenAt: null,
      notes: [],
    };

    person.messageCount += 1;
    person.lastSeenAt = message.timestamp ?? now;
    if (message.pushName && !person.displayNames.includes(message.pushName)) {
      person.displayNames.unshift(message.pushName);
      person.displayNames = person.displayNames.slice(0, 5);
    }

    const note = buildSafeNote(message, now);
    if (note) {
      person.notes.unshift(note);
      person.notes = dedupeNotes(person.notes).slice(0, this.settings.maxNotesPerPerson);
    }
    memory.people[message.participantJid] = person;

    const counter = memory.groupCounters[message.groupJid] ?? {
      sinceLastReview: 0,
      totalObserved: 0,
      buffer: [],
    };
    counter.sinceLastReview += 1;
    counter.totalObserved += 1;
    counter.buffer.push({
      at: message.timestamp ?? now,
      participantJid: message.participantJid,
      pushName: message.pushName ?? null,
      text: message.text,
    });

    let batch = null;
    if (counter.sinceLastReview >= this.settings.batchSize) {
      batch = {
        batchId: `batch-${Date.now().toString(36)}`,
        createdAt: now,
        groupJid: message.groupJid,
        status: 'pending_llm_review',
        messageCount: counter.buffer.length,
        messages: counter.buffer,
        guidance: [
          'Extrair apenas informacao explicita e util para boa relacao no grupo.',
          'Nao inferir nem guardar dados sensiveis, saude, politica, religiao, sexualidade, origem etnica, estado emocional vulneravel ou informacao financeira.',
          'Separar notas por participantJid.',
          'Preferir preferencias de comunicacao, disponibilidade para aulas e contexto pratico dito pela propria pessoa.',
        ],
      };
      memory.reviewBatches.unshift(batch);
      counter.sinceLastReview = 0;
      counter.buffer = [];
    }

    memory.groupCounters[message.groupJid] = counter;
    await this.write(memory);
    return { note, batch };
  }

  async contextForParticipant(participantJid) {
    if (!participantJid) {
      return '';
    }

    const memory = await this.read();
    const person = memory.people[participantJid];
    if (!person) {
      return '';
    }

    const lines = [
      `Pessoa atual: ${participantJid}`,
      person.displayNames.length ? `Nomes vistos: ${person.displayNames.join(', ')}` : null,
      `Mensagens observadas: ${person.messageCount}`,
      person.notes.length ? 'Notas permitidas:' : null,
      ...person.notes.map((note) => `- ${note.kind}: ${note.summary}`),
    ].filter(Boolean);
    return lines.join('\n');
  }

  async read() {
    return readJson(this.filePath, EMPTY_MEMORY);
  }

  async write(memory) {
    await writeJson(this.filePath, memory);
  }
}

function buildSafeNote(message, now) {
  const text = String(message.text ?? '').trim();
  if (!text || hasSensitiveSignal(text)) {
    return null;
  }

  const normalized = normalize(text);
  const kind = classifyUsefulInfo(normalized);
  if (!kind) {
    return null;
  }

  return {
    notedAt: now,
    sourceMessageId: message.messageId ?? null,
    groupJid: message.groupJid,
    kind,
    summary: summarizeText(text),
  };
}

function classifyUsefulInfo(normalized) {
  if (/\b(nao posso|não posso|posso|consigo|nao consigo|não consigo|chego tarde|vou chegar tarde|estou atrasado|estou atrasada|falto|vou faltar)\b/u.test(normalized)) {
    return 'disponibilidade';
  }
  if (/\b(prefiro|gosto mais|nao gosto|não gosto|melhor para mim|para mim e melhor|avisem|avisa)\b/u.test(normalized)) {
    return 'preferencia';
  }
  if (/\b(professor|formador|trabalho|turno|aula|teste|pra|ufcd|uc|entrega|prazo)\b/u.test(normalized)) {
    return 'contexto_pratico';
  }
  return null;
}

function hasSensitiveSignal(text) {
  return /\b(saude|saúde|doenca|doença|medico|médico|hospital|terapia|ansiedade|depressao|depressão|politica|política|partido|religiao|religião|igreja|sexual|orientacao|orientação|salario|salário|divida|dívida|banco|nif|password|senha|morada)\b/iu.test(text);
}

function summarizeText(text) {
  const clean = text.replace(/\s+/gu, ' ').trim();
  return clean.length > 180 ? `${clean.slice(0, 177)}...` : clean;
}

function dedupeNotes(notes) {
  const seen = new Set();
  return notes.filter((note) => {
    const key = `${note.kind}:${normalize(note.summary)}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function normalize(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}
