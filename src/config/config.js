import { resolve } from 'node:path';

import { readJson, readText } from '../storage/json-store.js';
import { resolvePaths } from './paths.js';

const DEFAULT_SETTINGS = {
  timeZone: 'Europe/Lisbon',
  tickIntervalMs: 60_000,
  whatsapp: {
    enabled: true,
    authDir: 'data/runtime/whatsapp-auth',
  },
  scheduler: {
    maxAlertLatenessMinutes: 180,
    pastEventRetentionDays: 7,
    weeklyAgenda: {
      enabled: true,
      dayOfWeek: 5,
      time: '22:00',
      includeEmptyGroups: false,
    },
  },
  adminUi: {
    enabled: true,
    host: '127.0.0.1',
    port: 3177,
  },
  assistant: {
    nameTags: ['@lume', 'lume', '@lumehub', 'lumehub'],
    authorizedGroupJids: [],
    maxGroupEvents: 5,
  },
};

export async function loadAppConfig(rootPath = process.cwd()) {
  const paths = resolvePaths(rootPath);
  const settings = {
    ...DEFAULT_SETTINGS,
    ...(await readJson(paths.settingsPath, DEFAULT_SETTINGS)),
  };
  settings.whatsapp = {
    ...DEFAULT_SETTINGS.whatsapp,
    ...(settings.whatsapp ?? {}),
  };
  settings.scheduler = {
    ...DEFAULT_SETTINGS.scheduler,
    ...(settings.scheduler ?? {}),
    weeklyAgenda: {
      ...DEFAULT_SETTINGS.scheduler.weeklyAgenda,
      ...(settings.scheduler?.weeklyAgenda ?? {}),
    },
  };
  settings.adminUi = {
    ...DEFAULT_SETTINGS.adminUi,
    ...(settings.adminUi ?? {}),
  };
  settings.assistant = {
    ...DEFAULT_SETTINGS.assistant,
    ...(settings.assistant ?? {}),
  };

  const adminJids = normaliseAdminIdentifiers(await readText(paths.adminPhonePath, ''));

  return {
    paths,
    settings: {
      ...settings,
      whatsapp: {
        ...settings.whatsapp,
        authDir: resolve(paths.root, settings.whatsapp.authDir),
      },
    },
    adminJid: adminJids[0] ?? null,
    adminJids,
  };
}

export function normaliseAdminIdentifiers(input) {
  return [...new Set(String(input)
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map(normalisePhoneToWhatsAppJid))];
}

export function normalisePhoneToWhatsAppJid(input) {
  const firstLine = String(input).trim();

  if (!firstLine) {
    return null;
  }

  if (firstLine.includes('@')) {
    return firstLine.replace(/:\d+(?=@)/u, '').toLowerCase();
  }

  const digits = firstLine.replace(/[^\d]/gu, '');
  if (digits.length < 8) {
    throw new Error('Admin phone number must contain at least 8 digits.');
  }

  return `${digits}@s.whatsapp.net`;
}
