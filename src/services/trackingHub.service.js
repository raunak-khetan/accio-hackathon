import { redis } from '../config/redis.js';

const listenersByChannel = new Map();
let subscriber = null;

function ensureSubscriber() {
  if (subscriber !== null) {
    return subscriber;
  }

  subscriber = redis.duplicate();
  subscriber.on('message', (channel, rawMessage) => {
    const listeners = listenersByChannel.get(channel);
    if (!listeners || listeners.size === 0) {
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(rawMessage);
    } catch {
      return;
    }

    for (const listener of [...listeners]) {
      listener(parsed);
    }
  });

  return subscriber;
}

export async function subscribe(channel, listener) {
  const client = ensureSubscriber();
  let listeners = listenersByChannel.get(channel);

  if (!listeners) {
    listeners = new Set();
    listenersByChannel.set(channel, listeners);
    listeners.add(listener);
    await client.subscribe(channel);
  } else {
    listeners.add(listener);
  }

  let active = true;
  return async () => {
    if (!active) {
      return;
    }
    active = false;

    const current = listenersByChannel.get(channel);
    if (!current) {
      return;
    }

    current.delete(listener);
    if (current.size === 0) {
      listenersByChannel.delete(channel);
      if (subscriber && subscriber.status !== 'end') {
        await subscriber.unsubscribe(channel);
      }
    }
  };
}

export function getActiveChannelCount() {
  return listenersByChannel.size;
}

export async function close() {
  listenersByChannel.clear();

  if (subscriber === null) {
    return;
  }

  const current = subscriber;
  subscriber = null;
  if (current.status !== 'end' && current.status !== 'wait') {
    await current.quit();
  }
}
