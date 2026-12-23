import { config } from '../config/index.js';
import { findOrderWithRestaurant } from '../models/order.model.js';
import { AppError } from '../utils/AppError.js';
import { calculateEtaSeconds } from './eta.service.js';
import { getRiderLocation, isRiderOnline } from './location.service.js';
import { isOrderActor } from './order.service.js';
import { isFinalState } from './stateMachine.js';
import { subscribe } from './trackingHub.service.js';
import { orderChannel, riderLocationChannel } from './trackingPublisher.service.js';

function formatEventPayload(type, state) {
  const etaSeconds = calculateEtaSeconds({
    status: state.status,
    riderLocation: state.riderLocation,
    restaurant: state.restaurant,
    delivery: state.delivery,
  });

  return {
    type,
    order_id: state.orderId,
    status: state.status,
    rider_id: state.riderId,
    rider_location: state.riderLocation,
    eta_seconds: etaSeconds,
    at: new Date().toISOString(),
  };
}

function writeSseData(response, payload) {
  if (response.writableEnded || response.destroyed) {
    return;
  }
  response.write(`data: ${JSON.stringify(payload)}\n\n`);
}

export async function streamOrderTracking({
  orderId,
  actor,
  request,
  response,
}) {
  const initialOrder = await findOrderWithRestaurant(orderId);
  if (!initialOrder) {
    throw new AppError({
      statusCode: 404,
      code: 'ORDER_NOT_FOUND',
      message: 'Order not found',
    });
  }

  if (!isOrderActor(initialOrder, actor.id, actor.role)) {
    throw new AppError({
      statusCode: 403,
      code: 'FORBIDDEN',
      message: 'You do not have access to this order',
    });
  }

  let closed = false;
  let ready = false;
  const buffer = [];
  let unsubOrder = null;
  let unsubRider = null;
  let heartbeatTimer = null;

  const state = {
    orderId,
    status: initialOrder.status,
    riderId: initialOrder.assigned_rider_id,
    riderLocation: null,
    restaurant: {
      lat: initialOrder.restaurant_lat,
      lng: initialOrder.restaurant_lng,
    },
    delivery: {
      lat: initialOrder.delivery_lat,
      lng: initialOrder.delivery_lng,
    },
  };

  async function cleanup() {
    if (closed) {
      return;
    }
    closed = true;

    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }

    const tasks = [];
    if (unsubOrder) {
      tasks.push(unsubOrder());
      unsubOrder = null;
    }
    if (unsubRider) {
      tasks.push(unsubRider());
      unsubRider = null;
    }

    await Promise.allSettled(tasks);
  }

  function closeStream() {
    cleanup().finally(() => {
      if (!response.writableEnded) {
        response.end();
      }
    });
  }

  async function subscribeToRider(riderId) {
    if (closed || !riderId) {
      return;
    }

    if (unsubRider) {
      await unsubRider();
      unsubRider = null;
    }

    unsubRider = await subscribe(riderLocationChannel(riderId), (msg) => {
      if (closed) {
        return;
      }

      if (!ready) {
        buffer.push({ kind: 'rider', msg });
        return;
      }

      state.riderLocation = { lat: msg.lat, lng: msg.lng };
      writeSseData(response, formatEventPayload('location', state));
    });
  }

  async function handleOrderMessage(msg) {
    if (closed) {
      return;
    }

    if (msg.type === 'status') {
      state.status = msg.status;
      writeSseData(response, formatEventPayload('status', state));
      if (isFinalState(state.status)) {
        writeSseData(response, formatEventPayload('end', state));
        closeStream();
      }
      return;
    }

    if (msg.type === 'rider_assigned') {
      state.riderId = msg.rider_id;
      if (await isRiderOnline(state.riderId)) {
        state.riderLocation = await getRiderLocation(state.riderId);
      }
      await subscribeToRider(state.riderId);
      writeSseData(response, formatEventPayload('rider_assigned', state));
    }
  }

  request.on('close', () => {
    cleanup();
  });

  unsubOrder = await subscribe(orderChannel(orderId), (msg) => {
    if (closed) {
      return;
    }
    if (!ready) {
      buffer.push({ kind: 'order', msg });
      return;
    }
    handleOrderMessage(msg);
  });

  const latestOrder = await findOrderWithRestaurant(orderId);
  if (latestOrder) {
    state.status = latestOrder.status;
    state.riderId = latestOrder.assigned_rider_id;
  }

  if (state.riderId) {
    if (await isRiderOnline(state.riderId)) {
      state.riderLocation = await getRiderLocation(state.riderId);
    }
    await subscribeToRider(state.riderId);
  }

  response.setHeader('Content-Type', 'text/event-stream');
  response.setHeader('Cache-Control', 'no-cache');
  response.setHeader('Connection', 'keep-alive');
  response.setHeader('X-Accel-Buffering', 'no');
  response.flushHeaders();

  writeSseData(response, formatEventPayload('snapshot', state));

  if (isFinalState(state.status)) {
    writeSseData(response, formatEventPayload('end', state));
    closeStream();
    return;
  }

  ready = true;

  for (const item of buffer) {
    if (closed) {
      break;
    }
    if (item.kind === 'order') {
      await handleOrderMessage(item.msg);
    } else if (item.kind === 'rider') {
      state.riderLocation = { lat: item.msg.lat, lng: item.msg.lng };
      writeSseData(response, formatEventPayload('location', state));
    }
  }
  buffer.length = 0;

  if (!closed) {
    heartbeatTimer = setInterval(() => {
      if (!response.writableEnded && !response.destroyed) {
        response.write(': ping\n\n');
      }
    }, config.sseHeartbeatSeconds * 1000);
    heartbeatTimer.unref();
  }
}
