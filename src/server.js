import { app } from './app.js';
import { config } from './config/index.js';
import { pool } from './config/db.js';
import { bootstrapAdmin } from './services/auth.service.js';

await bootstrapAdmin();

const server = app.listen(config.port, () => {
  console.log(`Tomato API listening on port ${config.port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(async (error) => {
      if (error) {
        console.error('Failed to close HTTP server:', error);
        process.exitCode = 1;
      }

      await pool.end();
    });
  });
}
