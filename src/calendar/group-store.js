import { groupCalendarPath, groupPromptPath } from '../config/paths.js';
import { readJson, readText, writeJson, writeText } from '../storage/json-store.js';

const EMPTY_GROUPS = {
  schemaVersion: 1,
  groups: [],
};

const EMPTY_CALENDAR = {
  schemaVersion: 1,
  events: [],
};

export class GroupStore {
  constructor(paths) {
    this.paths = paths;
  }

  async listGroups() {
    return (await this.readGroups()).groups;
  }

  async findGroup(jid) {
    return (await this.listGroups()).find((group) => group.jid === jid);
  }

  async requireGroup(jid) {
    const group = await this.findGroup(jid);
    if (!group) {
      throw new Error(`Unknown group: ${jid}`);
    }

    return group;
  }

  async addGroup(input) {
    const groups = await this.readGroups();
    const existing = groups.groups.find((group) => group.jid === input.jid);
    const next = {
      jid: input.jid.trim(),
      name: input.name.trim(),
      courseId: input.courseId?.trim().toUpperCase() || existing?.courseId || null,
      enabled: input.enabled ?? true,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    if (existing) {
      Object.assign(existing, next);
    } else {
      groups.groups.push(next);
    }

    groups.groups.sort((left, right) => left.name.localeCompare(right.name));
    await writeJson(this.paths.groupsPath, groups);
    await this.ensureGroupCalendar(next.jid);
    return next;
  }

  async ensureGroupCalendar(groupJid) {
    const calendarPath = groupCalendarPath(this.paths, groupJid);
    const calendar = await readJson(calendarPath, EMPTY_CALENDAR);
    await writeJson(calendarPath, calendar);
    return { groupJid, calendarPath };
  }

  async setPrompt(groupJid, content) {
    await this.requireGroup(groupJid);
    await writeText(groupPromptPath(this.paths, groupJid), content);
    return { groupJid, promptPath: groupPromptPath(this.paths, groupJid) };
  }

  async readPrompt(groupJid) {
    return readText(groupPromptPath(this.paths, groupJid), '');
  }

  async readGroups() {
    return readJson(this.paths.groupsPath, EMPTY_GROUPS);
  }
}
