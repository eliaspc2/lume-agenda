import { resolve } from 'node:path';

export function resolvePaths(rootPath = process.cwd()) {
  const root = resolve(rootPath);
  const dataRoot = resolve(root, 'data');
  const configRoot = resolve(root, 'config');

  return {
    root,
    dataRoot,
    configRoot,
    publicRoot: resolve(root, 'public'),
    settingsPath: resolve(configRoot, 'settings.json'),
    adminPhonePath: resolve(configRoot, 'admin-phone.txt'),
    groupsPath: resolve(dataRoot, 'groups', 'groups.json'),
    groupRoot: resolve(dataRoot, 'groups'),
    courseRoot: resolve(dataRoot, 'courses'),
    runtimeRoot: resolve(dataRoot, 'runtime'),
  };
}

export function groupDirectoryPath(paths, groupJid) {
  return resolve(paths.groupRoot, safeGroupDirectoryName(groupJid));
}

export function groupPromptPath(paths, groupJid) {
  return resolve(groupDirectoryPath(paths, groupJid), 'prompt.md');
}

export function groupCalendarPath(paths, groupJid) {
  return resolve(groupDirectoryPath(paths, groupJid), 'calendar.json');
}

export function courseDirectoryPath(paths, courseId) {
  return resolve(paths.courseRoot, String(courseId).trim().toUpperCase());
}

export function courseCalendarPath(paths, courseId) {
  return resolve(courseDirectoryPath(paths, courseId), 'calendar.json');
}

export function safeGroupDirectoryName(groupJid) {
  return groupJid.trim().replaceAll('/', '_');
}
