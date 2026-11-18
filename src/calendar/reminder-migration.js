export function migrateShortReminders(calendar) {
  let updated = 0;
  for (const event of calendar.events ?? []) {
    for (const alert of event.alerts ?? []) {
      if (alert.status !== 'pending') continue;
      const startsAt = Date.parse(event.startsAt);
      if (!Number.isFinite(startsAt)) continue;
      const leadMinutes = (startsAt - Date.parse(alert.sendAt)) / 60_000;
      const oldReminder = /\b(?:25|30)(?=\s*(?:min|m\b))/iu;
      if (!oldReminder.test(alert.rule ?? '') && !(!alert.rule && [25, 30].includes(leadMinutes))) continue;
      alert.sendAt = new Date(startsAt - 20 * 60_000).toISOString();
      alert.rule = alert.rule ? alert.rule.replace(oldReminder, '20') : '20 min antes';
      alert.text = alert.text?.replace(/\b(?:25|30)(?=\s*min)/giu, '20') ?? alert.text;
      updated += 1;
    }
  }
  return updated;
}
