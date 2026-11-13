export function migrateShortReminders(calendar) {
  let updated = 0;
  for (const event of calendar.events ?? []) {
    for (const alert of event.alerts ?? []) {
      if (alert.status !== 'pending') continue;
      const isThirtyMinutes = /\b30\s*(?:min|m\b)/iu.test(alert.rule ?? '')
        || (!alert.rule && Date.parse(event.startsAt) - Date.parse(alert.sendAt) === 30 * 60_000);
      if (!isThirtyMinutes) continue;
      const startsAt = Date.parse(event.startsAt);
      if (!Number.isFinite(startsAt)) continue;
      alert.sendAt = new Date(startsAt - 25 * 60_000).toISOString();
      alert.rule = (alert.rule ?? '30 min antes').replace(/\b30(?=\s*(?:min|m\b))/giu, '25');
      alert.text = alert.text?.replace(/\b30(?=\s*min)/giu, '25') ?? alert.text;
      updated += 1;
    }
  }
  return updated;
}
