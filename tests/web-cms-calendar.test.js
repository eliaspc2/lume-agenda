import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

test('WEB-CMS imports 22 VCs and 20 deadlines, handles DST and preserves deliveries on rerun', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-web-cms-'));
  try {
    const courseRoot = join(root, 'data/courses');
    await mkdir(courseRoot, { recursive: true });
    await writeFile(join(courseRoot, 'course-units.json'), await readFile(new URL('../data/courses/course-units.json', import.meta.url)));
    const script = fileURLToPath(new URL('../scripts/import-web-cms-calendar.js', import.meta.url));
    const run = () => execFileSync(process.execPath, [script], { cwd: root });
    const path = join(courseRoot, 'WEB-CMS/calendar.json');
    run();
    const calendar = JSON.parse(await readFile(path, 'utf8'));
    assert.equal(calendar.events.length, 42);
    const classes = calendar.events.filter((e) => e.metadata.kind === 'class');
    assert.equal(classes.length, 22);
    assert.equal(calendar.events.filter((e) => e.metadata.kind === 'deadline').length, 20);
    const assessments = calendar.events.filter((e) => /^AS\b/u.test(e.title));
    assert.equal(assessments.length, 18);
    assert.ok(assessments.every((e) => e.alerts.length === 0));
    assert.equal(classes.find((e) => e.title === 'VC1 UC02834').startsAt, '2027-04-06T19:00:00.000Z');
    assert.equal(classes.find((e) => e.title === 'VC0 UC02834').startsAt, '2027-03-24T20:00:00.000Z');
    for (const event of classes) {
      assert.deepEqual(event.targetGroupJids, ['120363433059145669@g.us']);
      assert.equal(event.metadata.durationMinutes, 60);
      assert.match(event.metadata.weekId, /^202[67]-W\d{2}$/u);
      assert.equal(event.alerts.length, event.title.startsWith('VC0 ') ? 2 : 3);
      assert.ok(event.alerts.every((a) => !a.text.includes('Link:')));
      const reminder = event.alerts.find((a) => a.rule === '25 min antes');
      assert.equal(Date.parse(event.startsAt) - Date.parse(reminder.sendAt), 1_500_000);
      assert.match(reminder.text, /com (João Silva|Nuno Henriques|Carlos Sampaio)/u);
    }
    const sent = classes[0].alerts[0];
    Object.assign(sent, { status: 'sent', sentAt: '2026-11-30T16:00:00Z', whatsAppMessageId: 'preserve-me' });
    await writeFile(path, JSON.stringify(calendar));
    run();
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), calendar);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
