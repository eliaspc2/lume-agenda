export class AlertScheduler {
  constructor({ calendarStore, whatsappGateway, logger = console }) {
    this.calendarStore = calendarStore;
    this.whatsappGateway = whatsappGateway;
    this.logger = logger;
    this.running = false;
  }

  async tick(now = new Date()) {
    if (this.running) {
      return { skipped: true, sent: 0, failed: 0 };
    }

    this.running = true;
    let sent = 0;
    let failed = 0;

    try {
      const dueAlerts = await this.calendarStore.dueAlerts(now);

      for (const { group, event, alert } of dueAlerts) {
        try {
          const result = await this.whatsappGateway.sendText({
            chatJid: group.jid,
            text: alert.text || event.message,
            idempotencyKey: `${alert.alertId}:${group.jid}`,
          });
          await this.calendarStore.markAlertSent(group.jid, event.eventId, alert.alertId, {
            ...result,
            courseId: event.courseId ?? null,
          }, now);
          sent += 1;
          this.logger.info?.('[scheduler] sent', { groupJid: group.jid, eventId: event.eventId, alertId: alert.alertId });
        } catch (error) {
          await this.calendarStore.markAlertFailed(group.jid, event.eventId, alert.alertId, error, now);
          failed += 1;
          this.logger.error?.('[scheduler] failed', { groupJid: group.jid, eventId: event.eventId, alertId: alert.alertId, error });
        }
      }

      return { skipped: false, sent, failed };
    } finally {
      this.running = false;
    }
  }
}
