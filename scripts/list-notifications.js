import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

const rootPath = process.cwd();
const reportPath = join(rootPath, 'docs', 'migrated-notifications.md');
const calendarSources = [
  { type: 'course', root: join(rootPath, 'data', 'courses') },
  { type: 'group', root: join(rootPath, 'data', 'groups') },
];

const notifications = [];

for (const source of calendarSources) {
  for (const ownerId of await listDirectories(source.root)) {
    const calendarPath = join(source.root, ownerId, 'calendar.json');
    const calendar = await readJson(calendarPath);
    if (!calendar) {
      continue;
    }

    for (const event of calendar.events ?? []) {
      for (const alert of event.alerts ?? []) {
        notifications.push({
          ownerType: source.type,
          ownerId,
          calendarPath: relative(rootPath, calendarPath),
          eventId: event.eventId,
          title: event.title,
          startsAt: event.startsAt,
          alertId: alert.alertId,
          sendAt: alert.sendAt,
          status: alert.status,
          rule: alert.rule ?? '',
          targetGroupJids: event.targetGroupJids?.length ? event.targetGroupJids.join(', ') : event.groupJid ?? '',
          sentAt: alert.sentAt ?? '',
          failedAt: alert.failedAt ?? '',
          error: alert.error ?? '',
        });
      }
    }
  }
}

notifications.sort((left, right) => {
  const bySendAt = left.sendAt.localeCompare(right.sendAt);
  if (bySendAt !== 0) {
    return bySendAt;
  }
  return left.title.localeCompare(right.title);
});

await mkdir(join(rootPath, 'docs'), { recursive: true });
await writeFile(reportPath, buildMarkdown(notifications), 'utf8');

console.log(`Wrote ${notifications.length} notifications to ${reportPath}`);

async function listDirectories(path) {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

function buildMarkdown(rows) {
  const statusCounts = rows.reduce((counts, row) => {
    counts[row.status] = (counts[row.status] ?? 0) + 1;
    return counts;
  }, {});

  const lines = [
    '# Notificacoes migradas',
    '',
    'Relatorio gerado a partir dos calendarios JSON atuais da Lume Agenda.',
    '',
    '## Onde estao listadas',
    '',
    '- `data/courses/EFA/calendar.json`',
    '- `data/courses/CET/calendar.json`',
    '- `data/groups/120363407930749323@g.us/calendar.json`',
    '',
    '## Resumo',
    '',
    `- Total: ${rows.length}`,
    ...Object.entries(statusCounts)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([status, count]) => `- ${status}: ${count}`),
    '',
    '## Lista completa',
    '',
    '| Envio | Estado | Calendario | Evento | Data do evento | Regra | Destino | Alert ID |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ];

  for (const row of rows) {
    lines.push([
      row.sendAt,
      row.status,
      row.calendarPath,
      row.title,
      row.startsAt,
      row.rule,
      row.targetGroupJids,
      row.alertId,
    ].map(tableCell).join(' | ').replace(/^/, '| ').replace(/$/, ' |'));
  }

  lines.push('');
  return `${lines.join('\n')}\n`;
}

function tableCell(value) {
  return String(value ?? '')
    .replaceAll('|', '\\|')
    .replace(/\s+/g, ' ')
    .trim();
}
