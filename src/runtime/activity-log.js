import { mkdir, appendFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export class ActivityLog {
  constructor({ limit = 300, filePath = null, logger = console } = {}) {
    this.limit = limit;
    this.filePath = filePath;
    this.logger = logger;
    this.entries = [];
    this.writeQueue = Promise.resolve();
  }

  append(type, data = {}) {
    const entry = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      at: new Date().toISOString(),
      type,
      ...data,
    };
    this.entries.push(entry);
    if (this.entries.length > this.limit) {
      this.entries.splice(0, this.entries.length - this.limit);
    }
    this.persist(entry);
    return entry;
  }

  list() {
    return [...this.entries].reverse();
  }

  persist(entry) {
    if (!this.filePath) {
      return;
    }

    this.writeQueue = this.writeQueue
      .then(async () => {
        await mkdir(dirname(this.filePath), { recursive: true });
        await appendFile(this.filePath, `${JSON.stringify(entry)}\n`, 'utf8');
      })
      .catch((error) => {
        this.logger.warn?.('[activity-log] failed to persist entry', {
          filePath: this.filePath,
          message: error.message,
        });
      });
  }
}
