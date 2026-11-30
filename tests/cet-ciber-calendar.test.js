import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

test('Ciber timetable replaces moved classes, preserves sent alerts and handles March DST', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-ciber-calendar-'));
  try {
    const dir = join(root, 'data/courses');
    await mkdir(join(dir, 'CET-CIBER'), { recursive: true });
    for (const file of ['course-units.json', 'courses.json']) {
      await writeFile(join(dir, file), await readFile(new URL(`../data/courses/${file}`, import.meta.url)));
    }
    const path = join(dir, 'CET-CIBER/calendar.json');
    const clock = 'import { mock } from "node:test"; mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-30T12:00:00Z") });';
    const script = fileURLToPath(new URL('../scripts/import-cet-ciber-q4-calendar.js', import.meta.url));
    const run = () => execFileSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(clock)}`, script], { cwd: root });
    run();
    const seed = JSON.parse(await readFile(path, 'utf8'));
    const event = seed.events.find((e) => e.title === 'VC1 UC01485');
    Object.assign(event.alerts[0], { status: 'sent', sentAt: event.alerts[0].sendAt, whatsAppMessageId: 'preserve-delivery' });
    event.metadata.meetUrl = 'https://meet.google.com/test-override';
    const moved = [
      ['VC3 UC01486', '2026-12-03T20:00:00.000Z', '2026-12-02T20:00:00.000Z', 120, 'Cronograma out a dez 2026 v3.pdf'],
      ['VC0 UC01485', '2026-12-02T20:00:00.000Z', '2026-12-03T21:00:00.000Z', 60, 'Cronograma out a de 2026_v2.pdf'],
      ['VC2 UC00613', '2027-03-24T20:00:00.000Z', '2027-03-25T20:00:00.000Z', 120, 'Cronograma TEC3_VC_nov 26 a março 27.pdf'],
    ];
    for (const [title, oldStart, , durationMinutes, source] of moved) {
      seed.events.push({ eventId: `old-${title}`, title, startsAt: oldStart, metadata: { durationMinutes, source }, alerts: [{ status: 'pending' }] });
    }
    await writeFile(path, JSON.stringify(seed));
    run();
    const result = JSON.parse(await readFile(path, 'utf8'));
    assert.deepEqual(result.events.find((e) => e.eventId === event.eventId), event);
    for (const [title, , newStart, minutes] of moved) {
      const matches = result.events.filter((e) => e.title === title);
      assert.equal(matches.length, 1, title);
      const [changed] = matches;
      assert.equal(changed.startsAt, newStart);
      assert.equal(changed.metadata.durationMinutes, minutes);
      assert.equal(Date.parse(newStart) - Date.parse(changed.alerts.find((a) => a.rule === '20 min antes').sendAt), 20 * 60_000);
    }
    const march = result.events.find((e) => e.title === 'VC3 UC00613');
    assert.equal(march.startsAt, '2027-03-30T19:00:00.000Z');
    assert.equal(march.metadata.durationMinutes, 120);
    assert.equal(march.alerts.find((a) => a.rule === '17:00 no proprio dia').sendAt, '2027-03-30T16:00:00.000Z');
    assert.equal(march.alerts.find((a) => a.rule === '20 min antes').sendAt, '2027-03-30T18:40:00.000Z');
    assert.equal(march.alerts.find((a) => a.rule === '24h depois').sendAt, '2027-03-31T21:00:00.000Z');
    assert.ok(result.events.filter((e) => e.startsAt.startsWith('2027-') && /UC0148[67]$/u.test(e.title)).every((e) => e.metadata.durationMinutes === 120));
    run();
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), result);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
