import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

test('Ciber timetable preserves sent alerts, November changes, two-hour classes and March DST', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-ciber-calendar-'));
  try {
    const dir = join(root, 'data/courses');
    await mkdir(join(dir, 'CET-CIBER'), { recursive: true });
    for (const file of ['course-units.json', 'courses.json', 'CET-CIBER/calendar.json']) {
      await writeFile(join(dir, file), await readFile(new URL(`../data/courses/${file}`, import.meta.url)));
    }
    const path = join(dir, 'CET-CIBER/calendar.json');
    const seed = JSON.parse(await readFile(path, 'utf8'));
    const event = seed.events.find((e) => e.title === 'VC0 UC01485');
    Object.assign(event.alerts[0], { status: 'sent', sentAt: '2026-12-02T17:00:00Z', whatsAppMessageId: 'preserve-delivery' });
    event.metadata.meetUrl = 'https://meet.google.com/test-override';
    await writeFile(path, JSON.stringify(seed));
    const run = () => execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/import-cet-ciber-q4-calendar.js', import.meta.url))], { cwd: root });
    run();
    const result = JSON.parse(await readFile(path, 'utf8'));
    assert.deepEqual(result.events.find((e) => e.eventId === event.eventId), event);
    const expected = [['VC2 UC01483', '2026-11-13T21:00:00.000Z'], ['VC3 UC01483', '2026-11-20T21:00:00.000Z'],
      ['VC4 UC01483', '2026-11-27T20:00:00.000Z'], ['VC5 UC01483', '2026-11-27T21:00:00.000Z'],
      ['VC2 UC00613', '2027-03-24T20:00:00.000Z'], ['VC3 UC00613', '2027-03-30T19:00:00.000Z']];
    for (const [title, at] of expected) assert.ok(result.events.some((e) => e.title === title && e.startsAt === at));
    const march = result.events.find((e) => e.title === 'VC3 UC00613');
    assert.equal(march.metadata.durationMinutes, 120);
    assert.equal(march.alerts.find((a) => a.rule === '17:00 no proprio dia').sendAt, '2027-03-30T16:00:00.000Z');
    assert.equal(march.alerts.find((a) => a.rule === '30 min antes').sendAt, '2027-03-30T18:30:00.000Z');
    assert.equal(march.alerts.find((a) => a.rule === '24h depois').sendAt, '2027-03-31T21:00:00.000Z');
    assert.ok(result.events.filter((e) => e.startsAt.startsWith('2027-') && /UC0148[67]$/u.test(e.title)).every((e) => e.metadata.durationMinutes === 120));
    run();
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), result);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
