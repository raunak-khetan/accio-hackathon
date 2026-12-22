import { removeOfflineRiders } from '../services/location.service.js';

const SWEEP_INTERVAL_MS = 5000;

let timer = null;

async function runSweep() {
  try {
    await removeOfflineRiders();
  } catch (error) {
    console.error('Offline sweeper failed:', error);
  }
}

export function start() {
  if (timer !== null) return;

  timer = setInterval(runSweep, SWEEP_INTERVAL_MS);
  timer.unref();
}

export function stop() {
  if (timer === null) return;

  clearInterval(timer);
  timer = null;
}
