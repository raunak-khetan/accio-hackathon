import { app } from './app.js';
import { config } from './config/index.js';
import { pool } from './config/db.js';
import { closeQueue } from './config/queue.js';
import { closeRedis } from './config/redis.js';
import { bootstrapAdmin } from './services/auth.service.js';
import './services/dispatchQueue.service.js';
import { close as closeTrackingHub } from './services/trackingHub.service.js';
import {
  start as startTrackingPublisher,
  stop as stopTrackingPublisher,
} from './services/trackingPublisher.service.js';
import {
  start as startDispatchWorker,
  stop as stopDispatchWorker,
} from './workers/dispatch.worker.js';
import {
  start as startDispatchSweeper,
  stop as stopDispatchSweeper,
} from './workers/dispatchSweeper.js';
import {
  start as startOfflineSweeper,
  stop as stopOfflineSweeper,
} from './workers/offlineSweeper.js';

await bootstrapAdmin();
startTrackingPublisher();
startOfflineSweeper();
startDispatchWorker();
startDispatchSweeper();

const server = app.listen(config.port, () => {
  console.log(`Tomato API listening on port ${config.port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopOfflineSweeper();
    stopDispatchSweeper();
    stopTrackingPublisher();
    server.close(async (error) => {
      if (error) {
        console.error('Failed to close HTTP server:', error);
        process.exitCode = 1;
      }

      await stopDispatchWorker();
      await closeQueue();
      await closeTrackingHub();
      await pool.end();
      await closeRedis();
    });
  });
}
