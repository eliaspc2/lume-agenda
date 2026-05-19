import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildDefaultAlertMessage,
  buildNoEventsReply,
  detectAgendaWindow,
  formatEventLine,
  isAgendaRequest,
} from '../src/assistant/response-style.js';

test('default alert style is short and includes explicit event date/time', () => {
  const message = buildDefaultAlertMessage({
    title: 'Aula de Matematica',
    startsAt: '2026-05-20T09:00:00+01:00',
    groupName: 'Turma A',
  });

  assert.match(message, /Lembrete/u);
  assert.match(message, /Aula de Matematica/u);
  assert.match(message, /20\/05\/26/u);
  assert.match(message, /09:00/u);
});

test('group replies keep a concise agenda-first style with light humor', () => {
  assert.equal(buildNoEventsReply('Turma A'), 'Nao tenho proximos eventos registados para Turma A. Agenda quietinha, por agora.');
  assert.equal(
    formatEventLine({ startsAt: '2026-05-20T09:00:00+01:00', title: 'Aula' }),
    '- 20/05/26, 09:00: Aula',
  );
});

test('agenda intent understands accented relative dates and ignores unrelated when follow-up text', () => {
  assert.equal(isAgendaRequest('lista as aulas de AMANHÃ'), true);
  assert.equal(isAgendaRequest('obrigado, só de amanhã'), true);
  assert.equal(isAgendaRequest('quando acabar quero que me avises'), false);

  const window = detectAgendaWindow('lista as aulas de AMANHÃ', new Date('2026-05-18T10:00:00+01:00'));
  assert.equal(window.kind, 'window');
  assert.equal(window.label, 'amanha');
  assert.equal(window.start.toISOString(), '2026-05-18T23:00:00.000Z');
  assert.equal(window.end.toISOString(), '2026-05-19T23:00:00.000Z');
});

test('agenda intent detects a single next class request', () => {
  const window = detectAgendaWindow('qual é a próxima aula?', new Date('2026-05-18T10:00:00+01:00'));
  assert.equal(window.kind, 'next');
  assert.equal(window.label, 'proxima aula');
});

test('agenda intent detects multi-week requests', () => {
  assert.equal(isAgendaRequest('mostra as próximas semanas'), true);

  const window = detectAgendaWindow('mostra as próximas 3 semanas', new Date('2026-05-19T10:00:00+01:00'));
  assert.equal(window.kind, 'window');
  assert.equal(window.label, 'proximas 3 semanas');
  assert.equal(window.weekCount, 3);
  assert.equal(window.groupBy, 'week');
  assert.equal(window.start.toISOString(), '2026-05-18T23:00:00.000Z');
  assert.equal(window.end.toISOString(), '2026-06-07T23:00:00.000Z');
});

test('agenda weeks follow Monday to Sunday calendar weeks', () => {
  const current = detectAgendaWindow('quando temos aulas esta semana?', new Date('2026-05-19T10:00:00+01:00'));
  assert.equal(current.label, 'esta semana');
  assert.equal(current.start.toISOString(), '2026-05-18T23:00:00.000Z');
  assert.equal(current.end.toISOString(), '2026-05-24T23:00:00.000Z');

  const next = detectAgendaWindow('e na próxima semana?', new Date('2026-05-19T10:00:00+01:00'));
  assert.equal(next.label, 'proxima semana');
  assert.equal(next.start.toISOString(), '2026-05-24T23:00:00.000Z');
  assert.equal(next.end.toISOString(), '2026-05-31T23:00:00.000Z');
});
