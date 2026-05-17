import { readFile, writeFile } from 'node:fs/promises';
import { resolvePaths } from '../src/config/paths.js';
import { buildStandardAlertText, loadCourseUnits } from '../src/calendar/alert-text.js';

const paths = resolvePaths(process.cwd());
const courseUnits = await loadCourseUnits(paths);
let updated = 0;

for (const courseId of Object.keys(courseUnits.courses ?? {})) {
  const calendarPath = `${paths.courseRoot}/${courseId}/calendar.json`;
  const calendar = JSON.parse(await readFile(calendarPath, 'utf8'));

  for (const event of calendar.events ?? []) {
    for (const alert of event.alerts ?? []) {
      const text = buildStandardAlertText({ courseId, event, alert, courseUnits });
      if (alert.text !== text) {
        alert.text = text;
        updated += 1;
      }
    }
  }

  await writeFile(calendarPath, `${JSON.stringify(calendar, null, 2)}\n`, 'utf8');
}

console.log(`Standardized ${updated} course alert texts.`);
