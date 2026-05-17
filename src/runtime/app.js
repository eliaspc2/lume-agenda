import { CalendarStore } from '../calendar/calendar-store.js';
import { GroupStore } from '../calendar/group-store.js';
import { AlertScheduler } from '../calendar/scheduler.js';
import { AssistantResponder } from '../assistant/responder.js';
import { shouldProcessInbound } from '../assistant/policy.js';
import { loadAppConfig } from '../config/config.js';
import { BaileysGateway } from '../whatsapp/baileys-gateway.js';
import { MockWhatsAppGateway } from '../whatsapp/mock-gateway.js';

export async function createApp({ rootPath = process.cwd(), gateway = null, logger = console } = {}) {
  const config = await loadAppConfig(rootPath);
  const groupStore = new GroupStore(config.paths);
  const calendarStore = new CalendarStore(config.paths);
  const whatsappGateway =
    gateway ??
    (config.settings.whatsapp.enabled
      ? new BaileysGateway({ authDir: config.settings.whatsapp.authDir, logger })
      : new MockWhatsAppGateway());
  const scheduler = new AlertScheduler({ calendarStore, whatsappGateway, logger });
  const responder = new AssistantResponder({ config, groupStore, calendarStore });

  return {
    config,
    groupStore,
    calendarStore,
    whatsappGateway,
    scheduler,
    responder,
    async start() {
      await whatsappGateway.start();
      whatsappGateway.subscribeInbound(async (message) => {
        const decision = shouldProcessInbound({
          message,
          adminJid: config.adminJid,
          selfJids: await whatsappGateway.getSelfJids(),
          nameTags: config.settings.assistant.nameTags,
        });

        if (!decision.allowed) {
          logger.info?.('[assistant] ignored', { reason: decision.reason, chatJid: message.chatJid });
          return;
        }

        const reply = await responder.buildReply(message);
        if (reply) {
          await whatsappGateway.sendText({
            chatJid: message.chatJid,
            text: reply,
            idempotencyKey: `reply:${message.messageId}`,
          });
        }
      });
    },
  };
}
