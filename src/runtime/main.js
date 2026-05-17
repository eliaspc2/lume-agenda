import { createApp } from './app.js';

const app = await createApp();
await app.start();

const pruneRetentionDays = app.config.settings.scheduler?.pastEventRetentionDays ?? 7;
const prunePastEvents = async () => {
  const result = await app.calendarStore.prunePastEvents({ olderThanDays: pruneRetentionDays });
  if (result.removed > 0) {
    console.log('[calendar] pruned past events', result);
  }
};

await prunePastEvents();
void app.scheduler.tick().catch((error) => console.error('[scheduler] initial tick failed', error));

setInterval(() => {
  void prunePastEvents().catch((error) => console.error('[calendar] prune failed', error));
  void app.scheduler.tick().catch((error) => console.error('[scheduler] tick failed', error));
}, app.config.settings.tickIntervalMs);

console.log('[lume-agenda] running');
