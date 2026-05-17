import test from 'node:test';
import assert from 'node:assert/strict';

import { buildDefaultAlertMessage, buildNoEventsReply, formatEventLine } from '../src/assistant/response-style.js';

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
