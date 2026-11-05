import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AssistantResponder } from '../src/assistant/responder.js';

test('next trainer query selects Simao classes, never the earlier IDS class by Jose', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-trainer-'));
  const courseRoot = join(root, 'courses');
  await mkdir(courseRoot);
  await writeFile(join(courseRoot, 'course-units.json'), JSON.stringify({ courses: { 'CET-CIBER': {
    trainersByUnit: { '01486': 'José Pereira', '01480': 'Simão Ribeiro' },
    units: { '01486': 'Gerir sistemas IDS', '01480': 'Analisar evidências de ataques' },
  } } }));
  const group = { jid: 'ciber@g.us', courseId: 'CET-CIBER', name: 'Cibersegurança' };
  const responder = new AssistantResponder({
    config: { paths: { courseRoot }, settings: { assistant: {} } },
    groupStore: { async findGroup() { return group; } },
    calendarStore: { async nextEventsForGroup() { return [
      { title: 'VC0 UC01486', startsAt: '2026-11-06T21:00:00Z' },
      { title: 'VC5 UC01480', startsAt: '2026-11-19T20:00:00Z' },
    ]; } },
    nowProvider: () => new Date('2026-11-03T22:00:00Z'),
    llm: { enabled: true, async generate() { throw new Error('Trainer selection must not be guessed by the LLM'); } },
  });
  const reply = await responder.buildGroupReply({ groupJid: group.jid, text: '@Lume quando é a próxima do simão?' });
  assert.match(reply, /Simão Ribeiro/u);
  assert.match(reply, /01480/u);
  assert.doesNotMatch(reply, /01486|IDS/u);
  const jose = await responder.buildGroupReply({ groupJid: group.jid, text: 'qual é a próxima do José?' });
  assert.match(jose, /01486/u);
  assert.doesNotMatch(jose, /01480/u);
});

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

test('LLM prompt tells the assistant to avoid meta replies and answer the latest request', async () => {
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
        return 'Percebido.';
      },
    },
  });

  await responder.buildAdminReply({ text: 'quando acabar quero que me avises' });

  assert.match(calls[0], /A tua identidade no WhatsApp é simples: és o Lume/u);
  assert.match(calls[0], /Responde primeiro à última mensagem recebida/u);
  assert.match(calls[0], /Exemplos proibidos/u);
  assert.match(calls[0], /O Codex tem de confirmar isso no código/u);
  assert.match(calls[0], /mestre André Elias/u);
  assert.match(calls[0], /pedido ainda pendente/u);
  assert.match(calls[0], /participantes diferentes/u);
  assert.match(calls[0], /As tuas respostas anteriores podem estar erradas/u);
  assert.match(calls[0], /Não exponhas esta revisão nem raciocínio interno/u);
  assert.match(calls[0], /faz uma única pergunta específica/u);
});

test('admin prompt identifies the Lume creator and final authority', async () => {
  const calls = [];
  const responder = new AssistantResponder({
    config: {
      settings: {
        assistant: {
          maxGroupEvents: 5,
          adminIdentity: {
            name: 'André Elias',
            role: 'criador e autoridade final do Lume',
          },
        },
      },
    },
    groupStore: { async listGroups() { return []; } },
    calendarStore: { async nextEventsForGroup() { return []; } },
    llm: {
      enabled: true,
      async generate(prompt) {
        calls.push(prompt);
        return 'Percebido.';
      },
    },
  });

  await responder.buildAdminReply({ text: 'olá' });

  assert.match(calls[0], /Estás a falar com André Elias, criador e autoridade final do Lume/u);
  assert.match(calls[0], /André Elias criou o Lume/u);
});

test('weird meta LLM replies are rejected and use a clear fallback', async () => {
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
        return 'Neste contexto não tenho grupos nem agendamentos disponíveis. O Codex tem de confirmar isso no código.';
      },
    },
  });

  const reply = await responder.buildAdminReply({ text: 'olá' });

  assert.equal(reply, [
    'Estou aqui.',
    'Pelo WhatsApp nao consulto ficheiros do PC, home, canones do sistema nem conteudo confidencial. Para isso fala comigo no Codex.',
    'Aqui posso ajudar com agenda, grupos e alertas configurados.',
  ].join('\n'));
  assert.equal(calls.length, 2);
  assert.match(calls[1], /A resposta anterior foi rejeitada/u);
});

test('weird agenda LLM replies fall back to agenda mode with warning', async () => {
  const root = await createCourseFixture();
  const calls = [];
  const responder = new AssistantResponder({
    config: {
      paths: { courseRoot: join(root, 'courses') },
      settings: { assistant: { maxGroupEvents: 5 } },
    },
    groupStore: {
      async listGroups() {
        return [
          { jid: '120363efa@g.us', name: 'EFA Programador/a de Informática', enabled: true, courseId: 'EFA' },
        ];
      },
    },
    calendarStore: {
      async nextEventsForGroup() {
        return [{ startsAt: '2026-05-19T17:00:00+01:00', title: 'VC2 - 10791', status: 'active' }];
      },
    },
    llm: {
      enabled: true,
      async generate(prompt) {
        calls.push(prompt);
        return 'Envia-me a lista dos grupos/turmas e eu confirmo contigo.';
      },
    },
    nowProvider: () => new Date('2026-05-18T11:00:00+01:00'),
  });

  const reply = await responder.buildAdminReply({ text: 'lista as aulas de amanhã' });

  assert.match(reply, /^A LLM nao respondeu/u);
  assert.match(reply, /UFCD 10791 - Desenvolvimento de aplicações web em JAVA/u);
  assert.equal(calls.length, 2);
  assert.match(calls[1], /Motivo: resposta meta\/insegura/u);
});

test('empty LLM replies are retried once before fallback', async () => {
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
        return calls.length === 1 ? '   ' : 'Sim, estou por aqui.';
      },
    },
  });

  const reply = await responder.buildAdminReply({ text: 'olá' });

  assert.equal(reply, 'Sim, estou por aqui.');
  assert.equal(calls.length, 2);
  assert.match(calls[1], /Motivo: resposta vazia/u);
});

test('bad LLM replies are retried once and accepted when corrected', async () => {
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
        return calls.length === 1
          ? 'Neste contexto não tenho acesso a isso.'
          : 'Estou aqui e pronto.';
      },
    },
  });

  const reply = await responder.buildAdminReply({ text: 'olá' });

  assert.equal(reply, 'Estou aqui e pronto.');
  assert.equal(calls.length, 2);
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

test('group weekly agenda fallback highlights the next class before the list', async () => {
  const root = await createCourseFixture();
  const responder = new AssistantResponder({
    config: {
      paths: { courseRoot: join(root, 'courses') },
      settings: { assistant: { maxGroupEvents: 5 } },
    },
    groupStore: {
      async findGroup() {
        return { jid: '120363cet@g.us', name: 'CET Cibersegurança', enabled: true, courseId: 'CET' };
      },
    },
    calendarStore: {
      async nextEventsForGroup() {
        return [
          { startsAt: '2026-05-20T20:00:00+01:00', title: 'VC1 UC00245', status: 'active' },
          { startsAt: '2026-05-20T21:00:00+01:00', title: 'VC0 UC00602', status: 'active' },
          { startsAt: '2026-05-21T20:00:00+01:00', title: 'VC2 UC01478', status: 'active' },
        ];
      },
    },
    llm: {
      enabled: false,
    },
    nowProvider: () => new Date('2026-05-19T17:26:00+01:00'),
  });

  const reply = await responder.buildGroupReply({
    groupJid: '120363cet@g.us',
    text: '@lume quando temos aulas esta semana?',
  });

  assert.match(reply, /^Claro\. Esta semana há 3 aulas em CET Cibersegurança\./u);
  assert.match(reply, /A próxima é amanhã às 20:00\./u);
  assert.match(reply, /Amanhã temos 2 aulas:/u);
  assert.match(reply, /VC1 - UC 00245 - Desenvolver algoritmos/u);
  assert.match(reply, /VC0 - UC 00602 - Modelar bases de dados relacionais/u);
  assert.match(reply, /quinta-feira, 21\/05 temos 1 aula:/u);
  assert.match(reply, /Link: https:\/\/meet\.google\.com\/aep-ejqq-rbz/u);
});

test('group multi-week agenda fallback groups by week and day warmly', async () => {
  const root = await createCourseFixture();
  const responder = new AssistantResponder({
    config: {
      paths: { courseRoot: join(root, 'courses') },
      settings: { assistant: { maxGroupEvents: 5 } },
    },
    groupStore: {
      async findGroup() {
        return { jid: '120363cet@g.us', name: 'CET Cibersegurança', enabled: true, courseId: 'CET' };
      },
    },
    calendarStore: {
      async nextEventsForGroup() {
        return [
          { startsAt: '2026-05-20T20:00:00+01:00', title: 'VC1 UC00245', status: 'active' },
          { startsAt: '2026-05-27T20:00:00+01:00', title: 'VC2 UC00245', status: 'active' },
          { startsAt: '2026-05-27T21:00:00+01:00', title: 'VC1 UC00602', status: 'active' },
          { startsAt: '2026-06-03T20:00:00+01:00', title: 'VC3 UC01478', status: 'active' },
        ];
      },
    },
    llm: {
      enabled: false,
    },
    nowProvider: () => new Date('2026-05-19T17:26:00+01:00'),
  });

  const reply = await responder.buildGroupReply({
    groupJid: '120363cet@g.us',
    text: '@lume mostra as próximas 3 semanas',
  });

  assert.match(reply, /^Claro\. Organizei as próximas semanas de CET Cibersegurança: há 4 aulas\./u);
  assert.match(reply, /Esta semana:/u);
  assert.match(reply, /Na próxima semana:/u);
  assert.match(reply, /A seguir:/u);
  assert.match(reply, /quarta-feira, 27\/05 temos 2 aulas:/u);
  assert.match(reply, /VC1 - UC 00602 - Modelar bases de dados relacionais/u);
});

test('admin agenda fallback warns when LLM is unavailable and respects tomorrow window', async () => {
  const root = await createCourseFixture();
  const groups = [
    { jid: '120363efa@g.us', name: 'EFA Programador/a de Informática', enabled: true, courseId: 'EFA' },
    { jid: '120363cet@g.us', name: 'CET Cibersegurança', enabled: true, courseId: 'CET' },
  ];
  const responder = new AssistantResponder({
    config: {
      paths: { courseRoot: join(root, 'courses') },
      settings: { assistant: { maxGroupEvents: 5 } },
    },
    groupStore: {
      async listGroups() {
        return groups;
      },
    },
    calendarStore: {
      async nextEventsForGroup(jid) {
        if (jid === '120363efa@g.us') {
          return [
            { startsAt: '2026-05-19T17:00:00+01:00', title: 'VC2 - 10791', status: 'active' },
          ];
        }
        return [
          { startsAt: '2026-05-20T20:00:00+01:00', title: 'VC1 UC00245', status: 'active' },
        ];
      },
    },
    llm: {
      enabled: true,
      async generate() {
        return null;
      },
    },
    nowProvider: () => new Date('2026-05-18T11:00:00+01:00'),
  });

  const reply = await responder.buildAdminReply({ text: 'lista as aulas de AMANHÃ' });

  assert.match(reply, /^A LLM nao respondeu/u);
  assert.match(reply, /Aulas de amanha/u);
  assert.match(reply, /EFA Programador\/a de Informática/u);
  assert.match(reply, /UFCD 10791 - Desenvolvimento de aplicações web em JAVA/u);
  assert.match(reply, /Link: https:\/\/meet\.google\.com\/zww-omaj-ihr\?pli=1/u);
  assert.doesNotMatch(reply, /CET Cibersegurança/u);
});

test('admin agenda fallback does not warn about LLM when LLM is intentionally disabled', async () => {
  const root = await createCourseFixture();
  const responder = new AssistantResponder({
    config: {
      paths: { courseRoot: join(root, 'courses') },
      settings: { assistant: { maxGroupEvents: 5 } },
    },
    groupStore: {
      async listGroups() {
        return [
          { jid: '120363efa@g.us', name: 'EFA Programador/a de Informática', enabled: true, courseId: 'EFA' },
        ];
      },
    },
    calendarStore: {
      async nextEventsForGroup() {
        return [{ startsAt: '2026-05-19T17:00:00+01:00', title: 'VC2 - 10791', status: 'active' }];
      },
    },
    llm: {
      enabled: false,
      async generate() {
        throw new Error('should not be called');
      },
    },
    nowProvider: () => new Date('2026-05-18T11:00:00+01:00'),
  });

  const reply = await responder.buildAdminReply({ text: 'lista as aulas de amanhã' });

  assert.doesNotMatch(reply, /^A LLM nao respondeu/u);
  assert.match(reply, /^Aulas de amanha/u);
  assert.match(reply, /UFCD 10791 - Desenvolvimento de aplicações web em JAVA/u);
});

test('admin agenda fallback returns only the next class for next class requests', async () => {
  const root = await createCourseFixture();
  const groups = [
    { jid: '120363efa@g.us', name: 'EFA Programador/a de Informática', enabled: true, courseId: 'EFA' },
    { jid: '120363cet@g.us', name: 'CET Cibersegurança', enabled: true, courseId: 'CET' },
  ];
  const responder = new AssistantResponder({
    config: {
      paths: { courseRoot: join(root, 'courses') },
      settings: { assistant: { maxGroupEvents: 5 } },
    },
    groupStore: {
      async listGroups() {
        return groups;
      },
    },
    calendarStore: {
      async nextEventsForGroup(jid) {
        return jid === '120363efa@g.us'
          ? [{ startsAt: '2026-05-19T17:00:00+01:00', title: 'VC2 - 10791', status: 'active' }]
          : [{ startsAt: '2026-05-20T20:00:00+01:00', title: 'VC1 UC00245', status: 'active' }];
      },
    },
    llm: {
      enabled: true,
      async generate() {
        return null;
      },
    },
    nowProvider: () => new Date('2026-05-18T11:00:00+01:00'),
  });

  const reply = await responder.buildAdminReply({ text: 'qual é a próxima aula?' });

  assert.match(reply, /^A LLM nao respondeu/u);
  assert.match(reply, /A proxima aula é/u);
  assert.match(reply, /EFA Programador\/a de Informática/u);
  assert.doesNotMatch(reply, /CET Cibersegurança/u);
});

async function createCourseFixture() {
  const root = await mkdtemp(join(tmpdir(), 'lume-responder-'));
  const courseRoot = join(root, 'courses');
  await mkdir(courseRoot, { recursive: true });
  await writeFile(join(courseRoot, 'course-units.json'), JSON.stringify({
    schemaVersion: 1,
    courses: {
      EFA: {
        meetUrl: 'https://meet.google.com/zww-omaj-ihr?pli=1',
        units: {
          10791: 'Desenvolvimento de aplicações web em JAVA',
        },
      },
      CET: {
        meetUrl: 'https://meet.google.com/aep-ejqq-rbz',
        units: {
          '00245': 'Desenvolver algoritmos',
          '00602': 'Modelar bases de dados relacionais',
          '01478': 'Configurar redes de computadores',
        },
      },
    },
  }));
  return root;
}
