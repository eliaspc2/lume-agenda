import { createApp } from './app.js';
import { startAdminUi } from '../admin/web-ui.js';
import { verifiedCodexModels } from '../assistant/codex-llm.js';

const app = await createApp();
await app.start();
const adminUi = startAdminUi(app);
const checkModels = () => app.llm.enabled
  ? verifiedCodexModels(app.llm).catch((error) => console.error('[llm] model catalog failed', error.message))
  : Promise.resolve();
void checkModels();

const pruneRetentionDays = app.config.settings.scheduler?.pastEventRetentionDays ?? 7;
const prunePastEvents = async () => {
  const result = await app.calendarStore.prunePastEvents({ olderThanDays: pruneRetentionDays });
  if (result.removed > 0) {
    console.log('[calendar] pruned past events', result);
  }
};

await prunePastEvents();
void app.scheduler.tick().catch((error) => console.error('[scheduler] initial tick failed', error));
void app.weeklyAgendaScheduler.tick().catch((error) => console.error('[weekly-agenda] initial tick failed', error));

setInterval(() => {
  void checkModels();
  void prunePastEvents().catch((error) => console.error('[calendar] prune failed', error));
  void app.scheduler.tick().catch((error) => console.error('[scheduler] tick failed', error));
  void app.weeklyAgendaScheduler.tick().catch((error) => console.error('[weekly-agenda] tick failed', error));
}, app.config.settings.tickIntervalMs);

console.log('[lume-agenda] running');

process.on('SIGINT', () => {
  adminUi?.close();
  process.exit(0);
});

process.on('SIGTERM', () => {
  adminUi?.close();
  process.exit(0);
});
