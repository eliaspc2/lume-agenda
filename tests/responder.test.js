import test from 'node:test';
import assert from 'node:assert/strict';

import { AssistantResponder } from '../src/assistant/responder.js';

test('admin fallback uses configured LLM when available', async () => {
  const calls = [];
  const responder = new AssistantResponder({
    config: { settings: { assistant: { maxGroupEvents: 5 } } },
    groupStore: {
      async listGroups() {
        return [];
      },
    },
    calendarStore: {
      async nextEventsForGroup() {
        return [];
      },
    },
    llm: {
      enabled: true,
      async generate(prompt) {
        calls.push(prompt);
        return 'Resposta pela LLM.';
      },
    },
  });

  const reply = await responder.buildAdminReply({ text: 'olá lume' });

  assert.equal(reply, 'Resposta pela LLM.');
  assert.equal(calls.length, 1);
  assert.match(calls[0], /Mensagem recebida: olá lume/u);
});

test('group general reply uses LLM with group context', async () => {
  const responder = new AssistantResponder({
    config: { settings: { assistant: { maxGroupEvents: 5 } } },
    groupStore: {
      async listGroups() {
        return [{ jid: '120363@g.us', name: 'Turma', enabled: true }];
      },
      async findGroup() {
        return { jid: '120363@g.us', name: 'Turma', enabled: true };
      },
    },
    calendarStore: {
      async nextEventsForGroup() {
        return [{ startsAt: '2026-05-20T09:00:00+01:00', title: 'Aula' }];
      },
    },
    llm: {
      enabled: true,
      async generate(prompt) {
        assert.match(prompt, /Grupo atual: Turma/u);
        assert.match(prompt, /Aula/u);
        return 'Olá, Turma.';
      },
    },
  });

  const reply = await responder.buildGroupReply({
    groupJid: '120363@g.us',
    text: 'conta uma piada leve',
  });

  assert.equal(reply, 'Olá, Turma.');
});
