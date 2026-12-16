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
      courseId: args.course,
    });
  }

  if (command === 'course' && subcommand === 'list') {
    return app.courseStore.listCourses();
  }

  if (command === 'course' && subcommand === 'add') {
    return app.courseStore.upsertCourse({
      courseId: requireArg(args, 'id'),
      name: requireArg(args, 'name'),
    });
  }

  if (command === 'group' && subcommand === 'prompt') {
    return app.groupStore.setPrompt(requireArg(args, 'jid'), await readFile(requireArg(args, 'file'), 'utf8'));
  }

  if (command === 'event' && subcommand === 'add') {
    const groupJid = args.group;
    const courseId = args.course;
    if (!groupJid && !courseId) {
      throw new Error('Missing --group or --course');
    }
    const course = courseId ? await app.courseStore.requireCourse(courseId) : null;
    const group = groupJid ? await app.groupStore.requireGroup(groupJid) : null;
    return app.calendarStore.addEvent({
      groupJid,
      courseId: course?.courseId ?? null,
      groupName: course?.name ?? group?.name ?? null,
      title: requireArg(args, 'title'),
      startsAt: requireArg(args, 'at'),
      message: args.message,
      alerts: args.alerts,
      defaultAlertPolicy: course && !args.alerts ? course.defaultAlertPolicy : null,
    });
  }

  if (command === 'event' && subcommand === 'list') {
    if (args.course) {
      return (await app.calendarStore.readCourseCalendar(args.course)).events;
    }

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
      'course list',
      'course add --id EFA --name <name>',
      'group list',
      'group add --jid <jid> --name <name> [--course EFA|CET-CIBER|...]',
      'group prompt --jid <jid> --file <prompt.md>',
      'event add --course <course-id> --title <title> --at <iso> --message <text>',
      'event add --group <jid> --title <title> --at <iso> --message <text> --alerts 24h,15m',
      'event list --group <jid>',
      'event list --course <course-id>',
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
