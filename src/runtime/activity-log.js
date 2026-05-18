export class ActivityLog {
  constructor({ limit = 300 } = {}) {
    this.limit = limit;
    this.entries = [];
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
    return entry;
  }

  list() {
    return [...this.entries].reverse();
  }
}
