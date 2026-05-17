import { readFile, writeFile } from 'node:fs/promises';
import { resolvePaths } from '../src/config/paths.js';
import { buildStandardAlertText, loadCourseUnits, shouldKeepAlertForEvent } from '../src/calendar/alert-text.js';

const paths = resolvePaths(process.cwd());
const courseUnits = await loadCourseUnits(paths);
let updated = 0;
let removed = 0;

for (const courseId of Object.keys(courseUnits.courses ?? {})) {
  const calendarPath = `${paths.courseRoot}/${courseId}/calendar.json`;
  const calendar = JSON.parse(await readFile(calendarPath, 'utf8'));

  for (const event of calendar.events ?? []) {
    const keptAlerts = [];
    for (const alert of event.alerts ?? []) {
      if (!shouldKeepAlertForEvent(event, alert)) {
        removed += 1;
        continue;
      }

      const text = buildStandardAlertText({ courseId, event, alert, courseUnits });
      if (alert.text !== text) {
        alert.text = text;
        updated += 1;
      }
      keptAlerts.push(alert);
    }
    event.alerts = keptAlerts;
  }

  await writeFile(calendarPath, `${JSON.stringify(calendar, null, 2)}\n`, 'utf8');
}

console.log(`Standardized ${updated} course alert texts; removed ${removed} disallowed alerts.`);
