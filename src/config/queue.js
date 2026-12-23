import { Queue } from 'bullmq';
import { createBullMqConnection } from './redis.js';

export const DISPATCH_QUEUE_NAME = 'dispatch';

const queueConnection = createBullMqConnection();

export const dispatchQueue = new Queue(DISPATCH_QUEUE_NAME, {
  connection: queueConnection,
});

export async function closeQueue() {
  await dispatchQueue.close();
  await queueConnection.quit();
}
