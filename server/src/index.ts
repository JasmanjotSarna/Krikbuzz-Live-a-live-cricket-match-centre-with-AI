import { loadConfig } from './config.js';
import { createDatabase, runMigrations } from './db.js';
import { createApp } from './app.js';
import { logger } from './logger.js';

async function main() {
  const config = loadConfig();
  const db = await createDatabase(config.databaseUrl);
  await runMigrations(db);

  const ctx = await createApp(db, config);

  if (config.runSimulator) {
    ctx.simulator.start();
  }

  ctx.server.listen(config.port, () => {
    logger.info('Krikbuzz Live server listening', {
      port: config.port,
      instanceId: config.instanceId,
      hasRedis: ctx.pubsub.hasRedis,
      hasDatabaseUrl: Boolean(config.databaseUrl),
    });
  });

  const shutdown = async () => {
    logger.info('Shutting down gracefully...');
    await ctx.close();
    ctx.server.close(() => process.exit(0));
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  logger.error('Fatal startup error', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
