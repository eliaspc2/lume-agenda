import { SHORT_REMINDER_MINUTES } from './time.js';

const OLD_REMINDER = /^\s*(?:20|25|30)(?=\s*(?:min(?:utos?)?\s+antes|m)\s*$)/iu;

export function migrateShortReminders(calendar) {
  let updated = 0;
  for (const event of calendar.events ?? []) {
    for (const alert of event.alerts ?? []) {
      if (alert.status !== 'pending') continue;
      const startsAt = Date.parse(event.startsAt);
      if (!Number.isFinite(startsAt)) continue;
      const leadMinutes = (startsAt - Date.parse(alert.sendAt)) / 60_000;
      if (!OLD_REMINDER.test(alert.rule ?? '') && !(!alert.rule && [20, 25, 30].includes(leadMinutes))) continue;
      alert.sendAt = new Date(startsAt - SHORT_REMINDER_MINUTES * 60_000).toISOString();
      alert.rule = `${SHORT_REMINDER_MINUTES} min antes`;
      alert.text = alert.text?.replace(/\b(?:20|25|30)(?=\s*min)/giu, String(SHORT_REMINDER_MINUTES)) ?? alert.text;
      updated += 1;
    }
  }
  return updated;
}
