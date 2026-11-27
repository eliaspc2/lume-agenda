import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

test('WEB-CMS imports 22 VCs and 4 proof deadlines without AS, handles DST and preserves deliveries on rerun', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lume-web-cms-'));
  try {
    const courseRoot = join(root, 'data/courses');
    await mkdir(courseRoot, { recursive: true });
    const courseUnits = await readFile(new URL('../data/courses/course-units.json', import.meta.url), 'utf8');
    const { meetUrl } = JSON.parse(courseUnits).courses['WEB-CMS'];
    assert.match(meetUrl, /^https:\/\/meet\.google\.com\//u);
    await writeFile(join(courseRoot, 'course-units.json'), courseUnits);
    const script = fileURLToPath(new URL('../scripts/import-web-cms-calendar.js', import.meta.url));
    const run = () => execFileSync(process.execPath, [script], { cwd: root });
    const path = join(courseRoot, 'WEB-CMS/calendar.json');
    run();
    const calendar = JSON.parse(await readFile(path, 'utf8'));
    assert.equal(calendar.events.length, 26);
    const classes = calendar.events.filter((e) => e.metadata.kind === 'class');
    assert.equal(classes.length, 22);
    const proofs = calendar.events.filter((e) => e.metadata.kind === 'deadline');
    assert.deepEqual(proofs.map((e) => [e.title.split(' - ')[1], e.startsAt, e.alerts.map((a) => a.sendAt)]), [
      ['UC02832', '2027-01-30T23:59:00.000Z', ['2027-01-30T16:00:00.000Z']],
      ['UC00627', '2027-03-04T23:59:00.000Z', ['2027-03-04T16:00:00.000Z']],
      ['UC02833', '2027-04-08T22:59:00.000Z', ['2027-04-08T15:00:00.000Z']],
      ['UC02834', '2027-05-20T22:59:00.000Z', ['2027-05-20T15:00:00.000Z']],
    ]);
    assert.ok(calendar.events.every((e) => !/^AS\b/u.test(e.title)));
    assert.equal(classes.find((e) => e.title === 'VC1 UC02834').startsAt, '2027-04-06T19:00:00.000Z');
    assert.equal(classes.find((e) => e.title === 'VC0 UC02834').startsAt, '2027-03-24T20:00:00.000Z');
    for (const event of classes) {
      assert.deepEqual(event.targetGroupJids, ['120363433059145669@g.us']);
      assert.equal(event.metadata.durationMinutes, 60);
      assert.match(event.metadata.weekId, /^202[67]-W\d{2}$/u);
      assert.equal(event.alerts.length, event.title.startsWith('VC0 ') ? 2 : 3);
      const reminder = event.alerts.find((a) => a.rule === '20 min antes');
      assert.equal(Date.parse(event.startsAt) - Date.parse(reminder.sendAt), 1_200_000);
      assert.ok(reminder.text.endsWith(`\nLink: ${meetUrl}`));
      assert.ok(event.alerts.filter((a) => a !== reminder).every((a) => !a.text.includes('Link:')));
      assert.match(reminder.text, /com (João Silva|Nuno Henriques|Carlos Sampaio)/u);
    }
    const sent = classes[0].alerts[0];
    Object.assign(sent, { status: 'sent', sentAt: '2026-11-30T16:00:00Z', whatsAppMessageId: 'preserve-me' });
    const obsoleteProof = {
      ...proofs[1],
      eventId: 'evt-d6bd07da1fca0f109e26a598f3e5c4f4',
      startsAt: '2027-02-24T23:59:00.000Z',
      alerts: [{ ...proofs[1].alerts[0], sendAt: '2027-02-24T16:00:00.000Z' }],
    };
    await writeFile(path, JSON.stringify({ ...calendar, events: [...calendar.events, obsoleteProof] }));
    run();
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), calendar);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
