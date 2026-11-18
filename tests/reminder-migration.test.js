import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateShortReminders } from '../src/calendar/reminder-migration.js';
import { buildStandardAlertText } from '../src/calendar/alert-text.js';
import { parseAlertTokens, buildAlertSendAt } from '../src/calendar/time.js';

test('20-minute migration changes pending reminders only, preserves IDs, links and delivery history', () => {
  const pending = { alertId: 'keep-id', rule: '25 min antes', status: 'pending', sendAt: '2026-11-19T19:35:00Z', text: 'Daqui a 25 min. Link: https://meet.google.com/example', metadata: { useCustomText: true } };
  const sent = { ...pending, status: 'sent', sentAt: '2026-11-18T19:35:00Z', whatsAppMessageId: 'keep-message' };
  const other = { ...pending, rule: '24h depois', sendAt: '2026-11-20T21:00:00Z' };
  const fixed = { ...pending, rule: '19:35 no proprio dia' };
  const calendar = { events: [{ startsAt: '2026-11-19T20:00:00Z', alerts: [pending, structuredClone(sent), structuredClone(other), structuredClone(fixed)] }] };
  assert.equal(migrateShortReminders(calendar), 1);
  assert.equal(pending.sendAt, '2026-11-19T19:40:00.000Z');
  assert.equal(pending.rule, '20 min antes');
  assert.equal(pending.alertId, 'keep-id');
  assert.equal(pending.text, 'Daqui a 20 min. Link: https://meet.google.com/example');
  assert.deepEqual(calendar.events[0].alerts.slice(1), [sent, other, fixed]);
  assert.equal(migrateShortReminders(calendar), 0);
  assert.deepEqual(parseAlertTokens(), ['24h', '20m']);
  assert.equal(buildAlertSendAt('2026-11-19T20:00:00Z', '20m'), pending.sendAt);
  const text = buildStandardAlertText({ courseId: 'test', event: { title: 'VC1 UC00001', startsAt: '2026-11-19T20:00:00Z', metadata: { meetUrl: 'https://meet.google.com/override' } }, alert: pending, courseUnits: { courses: {} } });
  assert.match(text, /Daqui a 20 min/u);
  assert.match(text, /https:\/\/meet.google.com\/override/u);
});
