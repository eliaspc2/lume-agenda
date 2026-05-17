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
  assistant: {
    nameTags: ['@lume', '@lumehub'],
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
  settings.assistant = {
    ...DEFAULT_SETTINGS.assistant,
    ...(settings.assistant ?? {}),
  };

  return {
    paths,
    settings: {
      ...settings,
      whatsapp: {
        ...settings.whatsapp,
        authDir: resolve(paths.root, settings.whatsapp.authDir),
      },
    },
    adminJid: normalisePhoneToWhatsAppJid(await readText(paths.adminPhonePath, '')),
  };
}

export function normalisePhoneToWhatsAppJid(input) {
  const firstLine = String(input)
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith('#'));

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
