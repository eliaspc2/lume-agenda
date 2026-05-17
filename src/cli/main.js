#!/usr/bin/env node
import { readFile } from 'node:fs/promises';

import { createApp } from '../runtime/app.js';

const [, , command, subcommand, ...rest] = process.argv;
const args = parseArgs(rest);
const app = await createApp({ gateway: { async start() {}, async stop() {}, async getSelfJids() { return []; }, subscribeInbound() { return () => {}; }, async sendText(input) { return { messageId: `cli_${Date.now()}`, chatJid: input.chatJid, acceptedAt: new Date().toISOString() }; } } });

try {
  const result = await run(command, subcommand, args, app);
  if (result !== undefined) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}

async function run(command, subcommand, args, app) {
  if (!command || command === 'help' || command === '--help') {
    return help();
  }

  if (command === 'status') {
    return {
      adminJid: app.config.adminJid,
      groups: await app.groupStore.listGroups(),
    };
  }

  if (command === 'group' && subcommand === 'list') {
    return app.groupStore.listGroups();
  }

  if (command === 'group' && subcommand === 'add') {
    return app.groupStore.addGroup({
      jid: requireArg(args, 'jid'),
      name: requireArg(args, 'name'),
    });
  }

  if (command === 'group' && subcommand === 'prompt') {
    return app.groupStore.setPrompt(requireArg(args, 'jid'), await readFile(requireArg(args, 'file'), 'utf8'));
  }

  if (command === 'event' && subcommand === 'add') {
    await app.groupStore.requireGroup(requireArg(args, 'group'));
    return app.calendarStore.addEvent({
      groupJid: requireArg(args, 'group'),
      title: requireArg(args, 'title'),
      startsAt: requireArg(args, 'at'),
      message: args.message,
      alerts: args.alerts ?? '24h,30m',
    });
  }

  if (command === 'event' && subcommand === 'list') {
    return app.calendarStore.listEvents(requireArg(args, 'group'));
  }

  if (command === 'tick') {
    return app.scheduler.tick();
  }

  throw new Error(`Unknown command: ${[command, subcommand].filter(Boolean).join(' ')}`);
}

function help() {
  return {
    commands: [
      'status',
      'group list',
      'group add --jid <jid> --name <name>',
      'group prompt --jid <jid> --file <prompt.md>',
      'event add --group <jid> --title <title> --at <iso> --message <text> --alerts 24h,30m',
      'event list --group <jid>',
      'tick',
      'start: npm start',
    ],
  };
}

function parseArgs(values) {
  const output = {};

  for (let index = 0; index < values.length; index += 1) {
    const item = values[index];
    if (!item.startsWith('--')) {
      throw new Error(`Unexpected argument: ${item}`);
    }

    const key = item.slice(2);
    const next = values[index + 1];
    if (!next || next.startsWith('--')) {
      output[key] = true;
      continue;
    }

    output[key] = next;
    index += 1;
  }

  return output;
}

function requireArg(args, name) {
  const value = args[name];
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Missing --${name}`);
  }

  return value.trim();
}
