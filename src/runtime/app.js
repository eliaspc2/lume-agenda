import { CalendarStore } from '../calendar/calendar-store.js';
import { CourseStore } from '../calendar/course-store.js';
import { GroupStore } from '../calendar/group-store.js';
import { AlertScheduler } from '../calendar/scheduler.js';
import { CodexLlm } from '../assistant/codex-llm.js';
import { AssistantResponder } from '../assistant/responder.js';
import { MessageHistoryStore } from '../assistant/message-history-store.js';
import { ApprovalRequestStore } from '../assistant/approval-request-store.js';
import { RelationshipMemoryStore } from '../assistant/relationship-memory-store.js';
import { shouldProcessInbound } from '../assistant/policy.js';
import { loadResponseStyle } from '../assistant/response-style.js';
import { loadAppConfig } from '../config/config.js';
import { BaileysGateway } from '../whatsapp/baileys-gateway.js';
import { MockWhatsAppGateway } from '../whatsapp/mock-gateway.js';
import { ActivityLog } from './activity-log.js';

export async function createApp({ rootPath = process.cwd(), gateway = null, logger = console } = {}) {
  const config = await loadAppConfig(rootPath);
  const responseStyle = await loadResponseStyle(config.paths);
  const groupStore = new GroupStore(config.paths);
  const courseStore = new CourseStore(config.paths);
  const calendarStore = new CalendarStore(config.paths);
  const messageHistoryStore = new MessageHistoryStore({
    paths: config.paths,
    settings: config.settings.assistant?.messageHistory,
  });
  const approvalRequestStore = new ApprovalRequestStore({ paths: config.paths });
  const relationshipMemoryStore = new RelationshipMemoryStore({
    paths: config.paths,
    settings: config.settings.assistant?.relationshipMemory,
  });
  const activityLog = new ActivityLog({
    limit: config.settings.adminUi?.activityLogLimit ?? 300,
    filePath: `${config.paths.runtimeRoot}/activity.log`,
    logger,
  });
  const whatsappGateway =
    gateway ??
    (config.settings.whatsapp.enabled
      ? new BaileysGateway({ authDir: config.settings.whatsapp.authDir, logger })
      : new MockWhatsAppGateway());
  const originalSendText = whatsappGateway.sendText.bind(whatsappGateway);
  whatsappGateway.sendText = async (input) => {
    const result = await originalSendText(input);
    await messageHistoryStore.record({
      direction: 'outbound',
      chatJid: input.chatJid,
      messageId: result.messageId,
      text: input.text,
      timestamp: result.acceptedAt,
      metadata: {
        idempotencyKey: input.idempotencyKey ?? null,
      },
    });
    activityLog.append('whatsapp.outbound', {
      chatJid: input.chatJid,
      messageId: result.messageId,
      text: input.text,
      idempotencyKey: input.idempotencyKey ?? null,
    });
    return result;
  };
  if (typeof whatsappGateway.sendImage === 'function') {
    const originalSendImage = whatsappGateway.sendImage.bind(whatsappGateway);
    whatsappGateway.sendImage = async (input) => {
      const result = await originalSendImage(input);
      const text = input.caption ?? input.text ?? '';
      await messageHistoryStore.record({
        direction: 'outbound',
        chatJid: input.chatJid,
        messageId: result.messageId,
        text,
        timestamp: result.acceptedAt,
        metadata: {
          idempotencyKey: input.idempotencyKey ?? null,
          mediaType: 'image',
          imagePath: input.imagePath ?? null,
          imageUrl: input.imageUrl ?? null,
        },
      });
      activityLog.append('whatsapp.outbound_image', {
        chatJid: input.chatJid,
        messageId: result.messageId,
        text,
        imagePath: input.imagePath ?? null,
        imageUrl: input.imageUrl ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
      });
      return result;
    };
  }
  const scheduler = new AlertScheduler({
    calendarStore,
    whatsappGateway,
    logger,
    maxAlertLatenessMinutes: config.settings.scheduler?.maxAlertLatenessMinutes,
  });
  const llm = new CodexLlm({
    rootPath: config.paths.root,
    settings: config.settings.assistant?.llm,
    logger,
  });
  const responder = new AssistantResponder({
    config,
    groupStore,
    calendarStore,
    llm,
    messageHistoryStore,
    activityLog,
    approvalRequestStore,
    relationshipMemoryStore,
    notifyAdmin: async (text) => {
      const [adminJid] = config.adminJids;
      if (!adminJid) {
        return null;
      }
      return whatsappGateway.sendText({
        chatJid: adminJid,
        text,
        idempotencyKey: `approval-admin:${Date.now()}`,
      });
    },
    notifyGroup: async (chatJid, text) => whatsappGateway.sendText({
      chatJid,
      text,
      idempotencyKey: `approval-group:${Date.now()}`,
    }),
  });

  return {
    config,
    responseStyle,
    groupStore,
    courseStore,
    calendarStore,
    whatsappGateway,
    scheduler,
    responder,
    llm,
    messageHistoryStore,
    approvalRequestStore,
    relationshipMemoryStore,
    activityLog,
    async start() {
      activityLog.append('runtime.start', {
        root: config.paths.root,
        whatsappEnabled: config.settings.whatsapp.enabled,
        llmEnabled: llm.enabled,
      });
      await whatsappGateway.start();
      whatsappGateway.subscribeInbound(async (message) => {
        activityLog.append('whatsapp.inbound', {
          chatJid: message.chatJid,
          participantJid: message.participantJid,
          groupJid: message.groupJid ?? null,
          messageId: message.messageId,
          text: message.text,
          pushName: message.pushName ?? null,
        });
        await messageHistoryStore.record({
          direction: 'inbound',
          chatJid: message.chatJid,
          participantJid: message.participantJid,
          messageId: message.messageId,
          text: message.text,
          timestamp: message.timestamp,
          metadata: {
            groupJid: message.groupJid ?? null,
            pushName: message.pushName ?? null,
          },
        });
        if (relationshipMemoryStore.enabled) {
          const relationshipObservation = await relationshipMemoryStore.observeGroupMessage(message);
          if (relationshipObservation?.note) {
            activityLog.append('relationship.note_saved', {
              chatJid: message.chatJid,
              groupJid: message.groupJid ?? null,
              participantJid: message.participantJid,
              messageId: message.messageId,
              kind: relationshipObservation.note.kind,
            });
          }
          if (relationshipObservation?.batch) {
            activityLog.append('relationship.batch_ready', {
              chatJid: message.chatJid,
              groupJid: message.groupJid ?? null,
              batchId: relationshipObservation.batch.batchId,
              messageCount: relationshipObservation.batch.messageCount,
              status: relationshipObservation.batch.status,
            });
          }
        }

        const enabledGroups = (await groupStore.listGroups()).filter((group) => group.enabled !== false);
        const configuredAuthorizedGroups = config.settings.assistant.authorizedGroupJids ?? [];
        const decision = shouldProcessInbound({
          message,
          adminJid: config.adminJids,
          selfJids: await whatsappGateway.getSelfJids(),
          nameTags: config.settings.assistant.nameTags,
          authorizedGroupJids: configuredAuthorizedGroups.length > 0
            ? configuredAuthorizedGroups
            : enabledGroups.map((group) => group.jid),
        });
        activityLog.append('assistant.decision', {
          chatJid: message.chatJid,
          participantJid: message.participantJid,
          messageId: message.messageId,
          allowed: decision.allowed,
          reason: decision.reason,
        });

        if (!decision.allowed) {
          logger.info?.('[assistant] ignored', {
            reason: decision.reason,
            chatJid: message.chatJid,
            participantJid: message.participantJid,
          });
          return;
        }

        await whatsappGateway.startTyping?.(message.chatJid);
        activityLog.append('whatsapp.presence', {
          chatJid: message.chatJid,
          messageId: message.messageId,
          state: 'composing',
        });
        try {
          const reply = await responder.buildReply(message);
          activityLog.append('assistant.reply_built', {
            chatJid: message.chatJid,
            messageId: message.messageId,
            hasReply: Boolean(reply),
            text: reply ?? null,
          });
          if (reply) {
            await whatsappGateway.sendText({
              chatJid: message.chatJid,
              text: reply,
              idempotencyKey: `reply:${message.messageId}`,
            });
          }
        } finally {
          await whatsappGateway.stopTyping?.(message.chatJid);
          activityLog.append('whatsapp.presence', {
            chatJid: message.chatJid,
            messageId: message.messageId,
            state: 'paused',
          });
        }
      });
    },
  };
}
