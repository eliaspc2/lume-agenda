import test from 'node:test';
import assert from 'node:assert/strict';

import { buildEventLabel, buildStandardAlertText, shouldHaveDayAfterAlert } from '../src/calendar/alert-text.js';

test('class labels and alerts use only the trainer configured for their course and unit', () => {
  const courseUnits = { courses: {
    'CET-CIBER': { units: { '01484': 'Redes' }, trainersByUnit: { '01484': 'Simão Ribeiro' } },
    'CET-DADOS': { units: { '01484': 'Outra matéria' }, trainersByUnit: { '01484': 'Outro formador' } },
  } };
  for (const [courseId, trainer] of [['CET-CIBER', 'Simão Ribeiro'], ['CET-DADOS', 'Outro formador']]) {
    const course = courseUnits.courses[courseId];
    assert.ok(buildEventLabel({ courseId, course, title: 'VC5 UC01484' }).includes(`com ${trainer}`));
    for (const rule of ['20:00 no dia anterior', '17:00 no proprio dia', '15 min antes', '24h depois']) {
      const text = buildStandardAlertText({ courseId, courseUnits, alert: { rule },
        event: { title: 'VC5 UC01484', startsAt: '2026-10-21T20:00:00Z' } });
      assert.ok(text.includes(`com ${trainer}`));
      assert.ok(!/[()]/u.test(text));
    }
    assert.ok(!buildEventLabel({ courseId, course, title: 'AS UC01484' }).includes('com '));
    assert.ok(!buildEventLabel({ courseId, course, title: 'Abertura do módulo UC01484' }).includes('com '));
    assert.equal(buildEventLabel({ courseId, course, title: 'VC0 UC99999' }), 'VC0 UC99999');
  }
});

const courseUnits = {
  courses: {
    EFA: {
      meetUrl: 'https://meet.google.com/zww-omaj-ihr?pli=1',
      units: {
        10795: 'Segurança no desenvolvimento de software',
      },
    },
    CET: {
      meetUrl: 'https://meet.google.com/aep-ejqq-rbz',
      units: {
        '00602': 'Modelar bases de dados relacionais',
      },
    },
  },
};

test('all class alerts explicitly mention one-hour or two-hour duration', () => {
  for (const durationMinutes of [undefined, 60, 120]) {
    const event = { title: 'VC2 UC00602', startsAt: '2026-10-26T20:00:00.000Z', metadata: { durationMinutes } };
    for (const rule of ['20:00 no dia anterior', '17:00 no proprio dia', '15 min antes', '24h depois']) {
      const text = buildStandardAlertText({ courseId: 'CET', event, alert: { rule }, courseUnits });
      assert.ok(text.includes(durationMinutes === 120 ? 'aula de 2 horas' : 'aula de 1 hora'));
    }
  }
});

test('standard EFA alerts include unit designation and Meet link for 15 min alert', () => {
  const event = {
    title: 'VC2 - 10795',
    startsAt: '2026-05-22T10:00:00.000Z',
  };

  assert.equal(
    buildStandardAlertText({
      courseId: 'EFA',
      event,
      alert: { rule: '20:00 no dia anterior' },
      courseUnits,
    }),
    'EFA - Amanhã, 22/05/2026, há VC2 - UFCD 10795 - Segurança no desenvolvimento de software · aula de 1 hora às *11:00*.',
  );
  assert.equal(
    buildStandardAlertText({
      courseId: 'EFA',
      event,
      alert: { rule: '15 min antes' },
      courseUnits,
    }),
    'EFA - Daqui a 15 min: VC2 - UFCD 10795 - Segurança no desenvolvimento de software · aula de 1 hora às *11:00*.\nLink: https://meet.google.com/zww-omaj-ihr?pli=1',
  );
  assert.equal(
    buildStandardAlertText({
      courseId: 'EFA',
      event,
      alert: { rule: '24h depois' },
      courseUnits,
    }),
    'EFA - Já passaram 24h do final da aula VC2 - UFCD 10795 - Segurança no desenvolvimento de software · aula de 1 hora. O teste já deveria estar feito.',
  );
});

test('standard alerts use the configured course name when provided', () => {
  assert.equal(
    buildStandardAlertText({
      courseId: 'EFA',
      courseInfo: { courseId: 'EFA', name: 'EFA Programador/a de Informática' },
      event: {
        title: 'VC2 - 10795',
        startsAt: '2026-05-22T10:00:00.000Z',
      },
      alert: { rule: '15 min antes' },
      courseUnits,
    }),
    'EFA Programador/a de Informática - Daqui a 15 min: VC2 - UFCD 10795 - Segurança no desenvolvimento de software · aula de 1 hora às *11:00*.\nLink: https://meet.google.com/zww-omaj-ihr?pli=1',
  );
});

test('standard CET alerts preserve leading zero UC codes', () => {
  const event = {
    title: 'VC0 UC00602',
    startsAt: '2026-05-20T20:00:00.000Z',
  };

  assert.equal(
    buildStandardAlertText({
      courseId: 'CET',
      event,
      alert: { rule: '15 min antes' },
      courseUnits,
    }),
    'CET - Daqui a 15 min: VC0 - UC 00602 - Modelar bases de dados relacionais · aula de 1 hora às *21:00*.\nLink: https://meet.google.com/aep-ejqq-rbz',
  );
});

test('standard alerts respect a course-specific unit label', () => {
  const text = buildStandardAlertText({
    courseId: 'CET-DADOS',
    event: { title: 'VC0 UFCD10672', startsAt: '2026-09-08T19:00:00.000Z', metadata: {} },
    alert: { rule: '17:00 no proprio dia' },
    courseUnits: {
      courses: {
        'CET-DADOS': {
          name: 'CET Ciência de Dados',
          unitLabel: 'UFCD',
          units: { '10672': 'Introdução à utilização e proteção dos dados pessoais' },
        },
      },
    },
  });

  assert.match(text, /VC0 - UFCD 10672 - Introdução/u);
});

test('short reminders prefer the event Meet link, then the unit link, then the course link', () => {
  const event = {
    title: 'VC0 UC00602',
    startsAt: '2026-05-20T20:00:00.000Z',
    metadata: {
      meetUrl: 'https://meet.google.com/rkp-rhfs-kcq',
    },
  };

  const catalog = { courses: { CET: {
    ...courseUnits.courses.CET,
    meetUrlsByUnit: { '00602': 'https://meet.google.com/unit-meet' },
  } } };
  const reminder = (candidate) => buildStandardAlertText({
    courseId: 'CET',
    event: candidate,
    alert: { rule: '15 min antes' },
    courseUnits: catalog,
  });
  assert.equal(reminder(event),
    'CET - Daqui a 15 min: VC0 - UC 00602 - Modelar bases de dados relacionais · aula de 1 hora às *21:00*.\nLink: https://meet.google.com/rkp-rhfs-kcq',
  );
  assert.ok(reminder({ ...event, metadata: {} }).endsWith('\nLink: https://meet.google.com/unit-meet'));
  assert.ok(reminder({ ...event, title: 'VC0 UC01478', metadata: {} }).endsWith('\nLink: https://meet.google.com/aep-ejqq-rbz'));
});

test('24h after alerts are only for VC numbers above zero', () => {
  assert.equal(shouldHaveDayAfterAlert({ title: 'VC0 - 3933' }), false);
  assert.equal(shouldHaveDayAfterAlert({ title: 'VC1 - 3933' }), true);
  assert.equal(shouldHaveDayAfterAlert({ title: 'VC2 UC01478' }), true);
  assert.equal(shouldHaveDayAfterAlert({ title: 'AS - 10795' }), false);
  assert.equal(shouldHaveDayAfterAlert({ title: 'PRA' }), false);
});

test('AS alerts use final deadline wording', () => {
  assert.equal(
    buildStandardAlertText({
      courseId: 'EFA',
      event: {
        title: 'AS - 10795',
        startsAt: '2026-05-31T18:00:00.000Z',
      },
      alert: { rule: 'Na hora do AS' },
      courseUnits,
    }),
    'EFA - Acabou o prazo de AS - UFCD 10795 - Segurança no desenvolvimento de software. Tem de estar tudo feito HOJE.',
  );
});

test('standard CET alerts avoid duplicating existing long titles', () => {
  const event = {
    title: 'CV4 — UC00631 Planear e instalar a infraestrutura de redes locais',
    startsAt: '2026-04-30T20:00:00.000Z',
  };
  const units = {
    courses: {
      CET: {
        meetUrl: 'https://meet.google.com/aep-ejqq-rbz',
        units: {
          '00631': 'Planear e instalar a infraestrutura de redes locais',
        },
      },
    },
  };

  assert.equal(
    buildStandardAlertText({
      courseId: 'CET',
      event,
      alert: { rule: '17:00 no proprio dia' },
      courseUnits: units,
    }),
    'CET - Hoje, 30/04/2026, há CV4 - UC 00631 - Planear e instalar a infraestrutura de redes locais · aula de 1 hora às *21:00*.',
  );
});
