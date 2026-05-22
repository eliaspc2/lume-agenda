import { isAbsolute, resolve } from 'node:path';

export class AlertScheduler {
  constructor({ calendarStore, whatsappGateway, logger = console, maxAlertLatenessMinutes = 180 }) {
    this.calendarStore = calendarStore;
    this.whatsappGateway = whatsappGateway;
    this.logger = logger;
    this.maxAlertLatenessMs = maxAlertLatenessMinutes * 60 * 1000;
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
        const ownerId = event.courseId ?? group.jid;
        const ownerType = event.courseId ? 'course' : 'group';

        try {
          if (this.isStale(alert, now)) {
            throw new Error('stale_alert_expired');
          }

          const text = alert.text || event.message;
          const image = resolveImagePath(this.calendarStore.paths.root, imageForAlert(event, alert));
          const idempotencyKey = `${alert.alertId}:${group.jid}`;
          const result = image && typeof this.whatsappGateway.sendImage === 'function'
            ? await this.whatsappGateway.sendImage({
              chatJid: group.jid,
              caption: text,
              idempotencyKey,
              ...image,
            })
            : await this.whatsappGateway.sendText({
              chatJid: group.jid,
              text,
              idempotencyKey,
            });
          await this.calendarStore.markAlertSent(ownerId, event.eventId, alert.alertId, result, now, ownerType);
          sent += 1;
          this.logger.info?.('[scheduler] sent', { groupJid: group.jid, eventId: event.eventId, alertId: alert.alertId });
        } catch (error) {
          await this.calendarStore.markAlertFailed(ownerId, event.eventId, alert.alertId, error, now, ownerType);
          failed += 1;
          this.logger.error?.('[scheduler] failed', { groupJid: group.jid, eventId: event.eventId, alertId: alert.alertId, error });
        }
      }

      return { skipped: false, sent, failed };
    } finally {
      this.running = false;
    }
  }

  isStale(alert, now) {
    return now.getTime() - Date.parse(alert.sendAt) > this.maxAlertLatenessMs;
  }
}

function imageForAlert(event, alert) {
  const imagePath = alert.imagePath ?? alert.metadata?.imagePath ?? event.metadata?.imagePath;
  if (imagePath) {
    return {
      imagePath,
      mimetype: alert.mimetype ?? alert.metadata?.mimetype ?? event.metadata?.imageMimeType ?? event.metadata?.mimetype,
    };
  }

  const imageUrl = alert.imageUrl ?? alert.metadata?.imageUrl ?? event.metadata?.imageUrl;
  if (imageUrl) {
    return {
      imageUrl,
      mimetype: alert.mimetype ?? alert.metadata?.mimetype ?? event.metadata?.imageMimeType ?? event.metadata?.mimetype,
    };
  }

  return null;
}

function resolveImagePath(rootPath, image) {
  if (!image?.imagePath || isAbsolute(image.imagePath)) {
    return image;
  }

  return {
    ...image,
    imagePath: resolve(rootPath, image.imagePath),
  };
}
