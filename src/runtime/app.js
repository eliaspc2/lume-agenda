import { CalendarStore } from '../calendar/calendar-store.js';
import { CourseStore } from '../calendar/course-store.js';
import { GroupStore } from '../calendar/group-store.js';
import { AlertScheduler, WeeklyAgendaScheduler } from '../calendar/scheduler.js';
import { CodexLlm } from '../assistant/codex-llm.js';
import { AssistantResponder } from '../assistant/responder.js';
import { MessageHistoryStore } from '../assistant/message-history-store.js';
import { ApprovalRequestStore } from '../assistant/approval-request-store.js';
import { RelationshipMemoryStore } from '../assistant/relationship-memory-store.js';
import { shouldProcessInbound } from '../assistant/policy.js';
import { loadAppConfig } from '../config/config.js';
import { BaileysGateway } from '../whatsapp/baileys-gateway.js';
import { MockWhatsAppGateway } from '../whatsapp/mock-gateway.js';
import { ActivityLog } from './activity-log.js';

const randomOfflineDelayMs = () => 2500 + Math.floor(Math.random() * 5000);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createInboundDeliveryQueue({ activityLog, logger, maxSeenMessages = 5_000 }) {
  const seenMessages = new Map();
  const chatQueues = new Map();

  function remember(message) {
    const key = `${message.chatJid}:${message.messageId}`;
    if (seenMessages.has(key)) {
      activityLog.append('whatsapp.inbound_duplicate', {
        chatJid: message.chatJid,
        messageId: message.messageId,
      });
      return false;
    }

    seenMessages.set(key, Date.now());
    while (seenMessages.size > maxSeenMessages) {
      seenMessages.delete(seenMessages.keys().next().value);
    }
    return true;
  }

  return {
    enqueue(message, handler) {
      if (!message?.chatJid || !message?.messageId || !remember(message)) {
        return Promise.resolve();
      }

      const previous = chatQueues.get(message.chatJid) ?? Promise.resolve();
      const queued = previous.catch((error) => {
        logger.warn?.('[assistant] previous inbound processing failed', { chatJid: message.chatJid, error });
      }).then(() => handler(message));
      chatQueues.set(message.chatJid, queued);
      void queued.finally(() => {
        if (chatQueues.get(message.chatJid) === queued) {
          chatQueues.delete(message.chatJid);
        }
      }).catch((error) => {
        logger.error?.('[assistant] inbound processing failed', { chatJid: message.chatJid, messageId: message.messageId, error });
        activityLog.append('assistant.processing_failed', {
          chatJid: message.chatJid,
          messageId: message.messageId,
          error: error instanceof Error ? error.message : String(error),
        });
      });
      return queued;
    },
  };
}

async function runGatewayAction(action, logger, label, details) {
  try {
    await action?.();
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn?.(`[whatsapp] ${label} failed`, { ...details, error: message });
    return { ok: false, error: message };
  }
}

async function setOnlineAndRead({ whatsappGateway, logger, activityLog, message }) {
  const onlineResult = await runGatewayAction(
    () => whatsappGateway.setOnline?.(),
    logger,
    'set online',
    { chatJid: message.chatJid, messageId: message.messageId },
  );
  activityLog.append('whatsapp.presence', {
    chatJid: message.chatJid,
    messageId: message.messageId,
    state: 'available',
    ok: onlineResult.ok,
    error: onlineResult.error ?? null,
  });
  const readResult = await runGatewayAction(
    () => whatsappGateway.markRead?.(message.key),
    logger,
    'mark read',
    { chatJid: message.chatJid, messageId: message.messageId },
  );
  activityLog.append('whatsapp.read', {
    chatJid: message.chatJid,
    messageId: message.messageId,
    hasKey: Boolean(message.key?.id && message.key?.remoteJid),
    ok: readResult.ok,
    error: readResult.error ?? null,
  });
}

async function setOfflineAfterDelay({
  whatsappGateway,
  logger,
  activityLog,
  message,
  presenceOfflineDelayMsProvider,
  sleep,
}) {
  const offlineDelayMs = Math.max(0, Number(presenceOfflineDelayMsProvider?.() ?? 0));
  activityLog.append('whatsapp.presence_delay', {
    chatJid: message.chatJid,
    messageId: message.messageId,
    offlineDelayMs,
  });
  await sleep(offlineDelayMs);
  const offlineResult = await runGatewayAction(
    () => whatsappGateway.setOffline?.(),
    logger,
    'set offline',
    { chatJid: message.chatJid, messageId: message.messageId },
  );
  activityLog.append('whatsapp.presence', {
    chatJid: message.chatJid,
    messageId: message.messageId,
    state: 'unavailable',
    ok: offlineResult.ok,
    error: offlineResult.error ?? null,
  });
}

export async function createApp({
  rootPath = process.cwd(),
  gateway = null,
  logger = console,
  presenceOfflineDelayMsProvider = randomOfflineDelayMs,
  sleep = delay,
} = {}) {
  const config = await loadAppConfig(rootPath);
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
  const weeklyAgendaScheduler = new WeeklyAgendaScheduler({
    calendarStore,
    whatsappGateway,
    logger,
    settings: config.settings.scheduler?.weeklyAgenda,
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
  const inboundQueue = createInboundDeliveryQueue({ activityLog, logger });

  return {
    config,
    groupStore,
    courseStore,
    calendarStore,
    whatsappGateway,
    scheduler,
    weeklyAgendaScheduler,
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
      const processInbound = async (message) => {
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
          if (decision.reason === 'group_requires_tag_or_reply') {
            await setOnlineAndRead({ whatsappGateway, logger, activityLog, message });
            await setOfflineAfterDelay({
              whatsappGateway,
              logger,
              activityLog,
              message,
              presenceOfflineDelayMsProvider,
              sleep,
            });
          }
          logger.info?.('[assistant] ignored', {
            reason: decision.reason,
            chatJid: message.chatJid,
            participantJid: message.participantJid,
          });
          return;
        }

        await setOnlineAndRead({ whatsappGateway, logger, activityLog, message });
        const typingResult = await runGatewayAction(
          () => whatsappGateway.startTyping?.(message.chatJid),
          logger,
          'start typing',
          { chatJid: message.chatJid, messageId: message.messageId },
        );
        activityLog.append('whatsapp.presence', {
          chatJid: message.chatJid,
          messageId: message.messageId,
          state: 'composing',
          ok: typingResult.ok,
          error: typingResult.error ?? null,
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
          const pausedResult = await runGatewayAction(
            () => whatsappGateway.stopTyping?.(message.chatJid),
            logger,
            'stop typing',
            { chatJid: message.chatJid, messageId: message.messageId },
          );
          activityLog.append('whatsapp.presence', {
            chatJid: message.chatJid,
            messageId: message.messageId,
            state: 'paused',
            ok: pausedResult.ok,
            error: pausedResult.error ?? null,
          });
          await setOfflineAfterDelay({
            whatsappGateway,
            logger,
            activityLog,
            message,
            presenceOfflineDelayMsProvider,
            sleep,
          });
        }
      };
      whatsappGateway.subscribeInbound((message) => {
        return inboundQueue.enqueue(message, processInbound);
      });
    },
  };
}
