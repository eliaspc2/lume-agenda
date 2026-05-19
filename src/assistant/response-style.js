import { readText } from '../storage/json-store.js';

export async function loadResponseStyle(paths) {
  return {
    sourcePath: `${paths.configRoot}/response-style.md`,
    content: await readText(`${paths.configRoot}/response-style.md`, DEFAULT_RESPONSE_STYLE),
    rules: DEFAULT_RESPONSE_STYLE_RULES,
  };
}

export function buildDefaultAlertMessage({ title, startsAt, groupName = null }) {
  const when = formatPtDateTime(startsAt);
  const target = groupName ? ` no grupo ${groupName}` : '';
  return `Lembrete${target}: ${title} em ${when}.`;
}

export function buildNoEventsReply(groupName) {
  return `Nao tenho proximos eventos registados para ${groupName}. Agenda quietinha, por agora.`;
}

export function buildAdminStatusReply(groupCount) {
  return `Lume Agenda ativo. Grupos configurados: ${groupCount}.`;
}

export function buildAdminFallbackReply() {
  return [
    'Estou aqui.',
    'Pelo WhatsApp nao consulto ficheiros do PC, home, canones do sistema nem conteudo confidencial. Para isso fala comigo no Codex.',
    'Aqui posso ajudar com agenda, grupos e alertas configurados.',
  ].join('\n');
}

export function buildLlmFallbackPrefix() {
  return 'A LLM nao respondeu. Em modo simples, consigo ver isto:';
}

export function formatEventLine(event) {
  return `- ${formatPtDateTime(event.startsAt)}: ${event.title}`;
}

export function buildGeneralGroupReply(groupName) {
  return [
    `Estou por aqui no ${groupName}.`,
    'Posso consultar a agenda deste grupo e responder com leveza dentro do contexto permitido. Alteracoes ao calendario ficam para o admin.',
  ].join('\n');
}

export function isAgendaRequest(text) {
  const normalized = normalizeForIntent(text);
  return /(^|\s)(agenda|calendario|evento|eventos|aula|aulas|horario|alerta|alertas|amanha|hoje|semana|semanas)(\s|$)/iu.test(normalized)
    || /(^|\s)(proxima|proximo|proximas|proximos|prox)(\s|$)/iu.test(normalized);
}

export function detectAgendaWindow(text, now = new Date()) {
  const normalized = normalizeForIntent(text);
  const start = startOfLisbonDay(now);
  const end = new Date(start);
  const currentWeekStart = startOfLisbonWeek(now);
  const nextWeekStart = addDays(currentWeekStart, 7);

  if (/(^|\s)(proxima|proximo|prox)(\s|$)/iu.test(normalized)
    && /(^|\s)(aula|aulas|evento|eventos)(\s|$)/iu.test(normalized)) {
    return { kind: 'next', label: 'proxima aula', start: new Date(now), end: null };
  }

  if (/(^|\s)amanha(\s|$)/iu.test(normalized)) {
    start.setDate(start.getDate() + 1);
    end.setTime(start.getTime());
    end.setDate(end.getDate() + 1);
    return { kind: 'window', label: 'amanha', start, end };
  }

  if (/(^|\s)hoje(\s|$)/iu.test(normalized)) {
    end.setDate(end.getDate() + 1);
    return { kind: 'window', label: 'hoje', start, end };
  }

  const weekCount = detectWeekCount(normalized);
  if (weekCount > 1) {
    const weekEnd = addDays(currentWeekStart, weekCount * 7);
    return {
      kind: 'window',
      label: `proximas ${weekCount} semanas`,
      start,
      end: weekEnd,
      weekCount,
      groupBy: 'week',
    };
  }

  if (/\bproxima\s+semana\b/u.test(normalized)) {
    return {
      kind: 'window',
      label: 'proxima semana',
      start: nextWeekStart,
      end: addDays(nextWeekStart, 7),
      weekCount: 1,
      groupBy: 'day',
    };
  }

  if (/(^|\s)(semana|semanas)(\s|$)/iu.test(normalized)) {
    return {
      kind: 'window',
      label: 'esta semana',
      start,
      end: nextWeekStart,
      weekCount: 1,
      groupBy: 'day',
    };
  }

  end.setDate(end.getDate() + 14);
  return { kind: 'window', label: 'proximos eventos', start, end };
}

function detectWeekCount(normalized) {
  const digitMatch = normalized.match(/\b(?:proximas?|seguintes?|varias?)\s+(\d{1,2})\s+semanas\b/u)
    ?? normalized.match(/\b(\d{1,2})\s+semanas\b/u);
  if (digitMatch) {
    return clampWeekCount(Number(digitMatch[1]));
  }

  const wordNumbers = new Map([
    ['duas', 2],
    ['dois', 2],
    ['tres', 3],
    ['quatro', 4],
  ]);
  const wordMatch = normalized.match(/\b(?:proximas?|seguintes?|varias?)\s+(duas|dois|tres|quatro)\s+semanas\b/u)
    ?? normalized.match(/\b(duas|dois|tres|quatro)\s+semanas\b/u);
  if (wordMatch) {
    return wordNumbers.get(wordMatch[1]) ?? 3;
  }

  if (/\b(?:proximas|seguintes|varias)\s+semanas\b/u.test(normalized)) {
    return 3;
  }

  return 1;
}

function clampWeekCount(value) {
  if (!Number.isFinite(value)) {
    return 3;
  }
  return Math.min(Math.max(Math.trunc(value), 2), 6);
}

function normalizeForIntent(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function startOfLisbonDay(value) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Lisbon',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const year = parts.find((part) => part.type === 'year').value;
  const month = parts.find((part) => part.type === 'month').value;
  const day = parts.find((part) => part.type === 'day').value;
  return new Date(`${year}-${month}-${day}T00:00:00+01:00`);
}

function startOfLisbonWeek(value) {
  const dayKey = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Lisbon',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value));
  const noon = new Date(`${dayKey}T12:00:00Z`);
  const jsDay = noon.getUTCDay();
  const mondayOffset = jsDay === 0 ? -6 : 1 - jsDay;
  noon.setUTCDate(noon.getUTCDate() + mondayOffset);
  const mondayKey = noon.toISOString().slice(0, 10);
  return new Date(`${mondayKey}T00:00:00+01:00`);
}

function addDays(value, days) {
  const result = new Date(value);
  result.setDate(result.getDate() + days);
  return result;
}

export function formatPtDateTime(value) {
  return new Date(value).toLocaleString('pt-PT', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Europe/Lisbon',
  });
}

const DEFAULT_RESPONSE_STYLE_RULES = {
  language: 'pt-PT',
  maxTone: 'curto_objetivo_humano',
  agendaTone: 'clareza_precisao_utilidade',
  groupHumor: 'leve_seguro_quando_nao_for_agenda',
};

const DEFAULT_RESPONSE_STYLE = [
  'Responder em Portugues de Portugal.',
  'Ser curto, objetivo e humano.',
  'Em agenda, priorizar clareza, precisao e utilidade.',
  'Em grupos, humor leve so fora de temas de calendario.',
  'Nao inventar datas, horas, grupos, JIDs, permissoes ou eventos.',
  'Alertas devem incluir sempre a data/hora do acontecimento.',
].join('\n');
