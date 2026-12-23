import 'dotenv/config';

const port = Number(process.env.PORT ?? 3000);
const riderOfflineSeconds = Number(process.env.RIDER_OFFLINE_SECONDS ?? 60);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}

if (!Number.isFinite(riderOfflineSeconds) || riderOfflineSeconds <= 0) {
  throw new Error('RIDER_OFFLINE_SECONDS must be a positive number');
}

export const config = Object.freeze({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port,
  databaseUrl:
    process.env.DATABASE_URL ??
    'postgres://tomato:tomato@localhost:5432/tomato',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  jwtSecret: process.env.JWT_SECRET ?? '',
  adminEmail: process.env.ADMIN_EMAIL ?? '',
  adminPassword: process.env.ADMIN_PASSWORD ?? '',
  enableEval: process.env.ENABLE_EVAL === 'true',
  webhookSecret: process.env.WEBHOOK_SECRET ?? '',
  riderOfflineSeconds,
  offerTtlSeconds: Number(process.env.OFFER_TTL_SECONDS ?? 30),
  dispatchRadiusKm: Number(process.env.DISPATCH_RADIUS_KM ?? 5),
  dispatchMaxRadiusKm: Number(process.env.DISPATCH_MAX_RADIUS_KM ?? 10),
  dispatchConcurrency: Number(process.env.DISPATCH_CONCURRENCY ?? 10),
  dispatchRetrySeconds: Number(process.env.DISPATCH_RETRY_SECONDS ?? 10),
  dispatchGiveUpMinutes: Number(process.env.DISPATCH_GIVE_UP_MINUTES ?? 10),
  batchNearRuleEnabled: process.env.BATCH_NEAR_RULE_ENABLED !== 'false',
  batchMaxPickupKm: Number(process.env.BATCH_MAX_PICKUP_KM ?? 1.5),
  batchMaxDropKm: Number(process.env.BATCH_MAX_DROP_KM ?? 2.5),
  migrationsDir: process.env.MIGRATIONS_DIR ?? 'migrations',
});
