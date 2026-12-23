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
  averageSpeedKmh: Number(process.env.AVERAGE_SPEED_KMH ?? 25),
  roadDistanceFactor: Number(process.env.ROAD_DISTANCE_FACTOR ?? 1.3),
  sseHeartbeatSeconds: Number(process.env.SSE_HEARTBEAT_SECONDS ?? 15),
  rateLimitEnabled: process.env.RATE_LIMIT_ENABLED !== 'false',
  rateLimitWritesPerMinute: Number(process.env.RATE_LIMIT_WRITES_PER_MINUTE ?? 300),
  rateLimitAuthPerMinute: Number(process.env.RATE_LIMIT_AUTH_PER_MINUTE ?? 20),
  llmProvider: process.env.LLM_PROVIDER ?? 'gemini',
  llmApiKey: process.env.LLM_API_KEY ?? '',
  llmModel: process.env.LLM_MODEL ?? '',
  llmTimeoutSeconds: Number(process.env.LLM_TIMEOUT_SECONDS ?? 20),
  supportAsksPerMinute: Number(process.env.SUPPORT_ASKS_PER_MINUTE ?? 20),
  delayPaymentSeconds: Number(process.env.DELAY_PAYMENT_SECONDS ?? 120),
  delayPrepSeconds: Number(process.env.DELAY_PREP_SECONDS ?? 900),
  delayDispatchSeconds: Number(process.env.DELAY_DISPATCH_SECONDS ?? 120),
  delayPickupSeconds: Number(process.env.DELAY_PICKUP_SECONDS ?? 600),
  delayDeliverySeconds: Number(process.env.DELAY_DELIVERY_SECONDS ?? 1200),
  migrationsDir: process.env.MIGRATIONS_DIR ?? 'migrations',
});
