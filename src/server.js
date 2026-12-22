import { app } from './app.js';
import { config } from './config/index.js';
import { pool } from './config/db.js';
import { closeRedis } from './config/redis.js';
import { bootstrapAdmin } from './services/auth.service.js';
import {
  start as startOfflineSweeper,
  stop as stopOfflineSweeper,
} from './workers/offlineSweeper.js';

await bootstrapAdmin();
startOfflineSweeper();

const server = app.listen(config.port, () => {
  console.log(`Tomato API listening on port ${config.port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopOfflineSweeper();
    server.close(async (error) => {
      if (error) {
        console.error('Failed to close HTTP server:', error);
        process.exitCode = 1;
      }

      await pool.end();
      await closeRedis();
    });
  });
}
