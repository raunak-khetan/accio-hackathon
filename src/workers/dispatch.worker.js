import { Worker } from 'bullmq';
import { config } from '../config/index.js';
import { DISPATCH_QUEUE_NAME } from '../config/queue.js';
import { createBullMqConnection } from '../config/redis.js';
import { dispatchOrder } from '../services/dispatch.service.js';
import { expireOffer } from '../services/offer.service.js';
import {
  JOB_DISPATCH_ORDER,
  JOB_EXPIRE_OFFER,
} from '../services/dispatchQueue.service.js';

let worker = null;
let workerConnection = null;

async function processJob(job) {
  if (job.name === JOB_DISPATCH_ORDER) {
    await dispatchOrder(job.data.orderId);
    return;
  }

  if (job.name === JOB_EXPIRE_OFFER) {
    await expireOffer(job.data.offerId);
  }
}

export function start() {
  if (worker !== null) {
    return worker;
  }

  workerConnection = createBullMqConnection();
  worker = new Worker(DISPATCH_QUEUE_NAME, processJob, {
    connection: workerConnection,
    concurrency: config.dispatchConcurrency,
  });

  worker.on('failed', (job, error) => {
    console.error(`Dispatch job ${job?.id} failed:`, error);
  });

  return worker;
}

export async function stop() {
  if (worker !== null) {
    await worker.close();
    worker = null;
  }

  if (workerConnection !== null) {
    await workerConnection.quit();
    workerConnection = null;
  }
}
