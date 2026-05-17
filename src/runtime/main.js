import { createApp } from './app.js';

const app = await createApp();
await app.start();

setInterval(() => {
  void app.scheduler.tick().catch((error) => console.error('[scheduler] tick failed', error));
}, app.config.settings.tickIntervalMs);

console.log('[lume-agenda] running');
