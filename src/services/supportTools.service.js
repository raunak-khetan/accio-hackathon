import { z } from 'zod';
import {
  findOrderById,
  findRecentOrdersByCustomer,
} from '../models/order.model.js';
import { findEventsByOrderId } from '../models/orderEvent.model.js';
import { classifyDelay } from './delay.service.js';
import { getOrderEta } from './eta.service.js';

const uuidSchema = z.string().uuid();

const NOT_FOUND_RESULT = Object.freeze({ error: 'ORDER_NOT_FOUND' });

async function loadAuthorizedOrder(args, user) {
  const parsedId = uuidSchema.safeParse(args?.order_id);
  if (!parsedId.success) {
    return null;
  }

  const order = await findOrderById(parsedId.data);
  if (!order) {
    return null;
  }

  if (user?.role === 'admin') {
    return order;
  }

  if (user?.role === 'customer' && order.customer_id === user.id) {
    return order;
  }

  return null;
}

export async function get_order(args, user) {
  try {
    const order = await loadAuthorizedOrder(args, user);
    if (!order) {
      return { ...NOT_FOUND_RESULT };
    }

    return {
      order_id: order.id,
      status: order.status,
      total: order.total,
      created_at: order.created_at,
      updated_at: order.updated_at,
      rider_assigned: order.assigned_rider_id !== null,
    };
  } catch {
    return { ...NOT_FOUND_RESULT };
  }
}

export async function get_order_timeline(args, user) {
  try {
    const order = await loadAuthorizedOrder(args, user);
    if (!order) {
      return { ...NOT_FOUND_RESULT };
    }

    const events = await findEventsByOrderId(order.id);
    return {
      order_id: order.id,
      timeline: events.map((event) => ({
        status: event.to_status,
        at: event.created_at,
      })),
    };
  } catch {
    return { ...NOT_FOUND_RESULT };
  }
}

export async function get_tracking(args, user) {
  try {
    const order = await loadAuthorizedOrder(args, user);
    if (!order) {
      return { ...NOT_FOUND_RESULT };
    }

    const eta = await getOrderEta(order.id);
    return {
      order_id: order.id,
      status: order.status,
      rider_location: eta?.rider_location ?? null,
      eta_seconds: eta?.eta_seconds ?? null,
    };
  } catch {
    return { ...NOT_FOUND_RESULT };
  }
}

export async function get_delay_analysis(args, user) {
  try {
    const order = await loadAuthorizedOrder(args, user);
    if (!order) {
      return { ...NOT_FOUND_RESULT };
    }

    const events = await findEventsByOrderId(order.id);
    return classifyDelay({
      status: order.status,
      events,
      now: new Date(),
    });
  } catch {
    return { ...NOT_FOUND_RESULT };
  }
}

export async function list_my_recent_orders(_args, user) {
  try {
    if (!user || user.role === 'admin' || !uuidSchema.safeParse(user.id).success) {
      return { orders: [] };
    }

    const rows = await findRecentOrdersByCustomer(user.id, 5);
    return {
      orders: rows.map((row) => ({
        order_id: row.id,
        status: row.status,
        created_at: row.created_at,
      })),
    };
  } catch {
    return { orders: [] };
  }
}

export const SUPPORT_TOOL_HANDLERS = Object.freeze({
  get_order,
  get_order_timeline,
  get_tracking,
  get_delay_analysis,
  list_my_recent_orders,
});

export const SUPPORT_TOOL_DEFINITIONS = [
  {
    name: 'get_order',
    description:
      'Get the status, total, timestamps, and rider assignment flag for an order.',
    parameters: {
      type: 'object',
      properties: {
        order_id: { type: 'string', description: 'UUID of the order' },
      },
      required: ['order_id'],
    },
  },
  {
    name: 'get_order_timeline',
    description:
      'Get the chronological status history of an order from oldest to newest.',
    parameters: {
      type: 'object',
      properties: {
        order_id: { type: 'string', description: 'UUID of the order' },
      },
      required: ['order_id'],
    },
  },
  {
    name: 'get_tracking',
    description:
      'Get current live tracking status, rider location, and ETA in seconds for an order.',
    parameters: {
      type: 'object',
      properties: {
        order_id: { type: 'string', description: 'UUID of the order' },
      },
      required: ['order_id'],
    },
  },
  {
    name: 'get_delay_analysis',
    description:
      'Analyze stage durations and return whether an order is late and the delay category.',
    parameters: {
      type: 'object',
      properties: {
        order_id: { type: 'string', description: 'UUID of the order' },
      },
      required: ['order_id'],
    },
  },
  {
    name: 'list_my_recent_orders',
    description:
      'List the 5 most recent orders placed by the current customer.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
];

export async function executeSupportTool(name, args, user) {
  const handler = SUPPORT_TOOL_HANDLERS[name];
  if (!handler) {
    return { error: 'UNKNOWN_TOOL' };
  }
  return handler(args ?? {}, user);
}
