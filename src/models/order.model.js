import { pool } from '../config/db.js';

function mapOrderRow(row, items = undefined) {
  const order = {
    id: row.id,
    customer_id: row.customer_id,
    restaurant_id: row.restaurant_id,
    assigned_rider_id: row.assigned_rider_id,
    status: row.status,
    total: row.total_paise,
    delivery_lat: row.delivery_lat,
    delivery_lng: row.delivery_lng,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };

  if (items !== undefined) {
    order.items = items;
  }

  return order;
}

export async function findRestaurantById(restaurantId, db = pool) {
  const { rows } = await db.query(
    `SELECT user_id, name, lat, lng
     FROM restaurants
     WHERE user_id = $1`,
    [restaurantId],
  );

  return rows[0] ?? null;
}

export async function findCustomerDefaults(customerId, db = pool) {
  const { rows } = await db.query(
    `SELECT default_lat, default_lng
     FROM customers
     WHERE user_id = $1`,
    [customerId],
  );

  return rows[0] ?? null;
}

export async function insertOrder(
  client,
  { customerId, restaurantId, totalPaise, deliveryLat, deliveryLng, items },
) {
  const { rows: orderRows } = await client.query(
    `INSERT INTO orders (customer_id, restaurant_id, status, total_paise, delivery_lat, delivery_lng)
     VALUES ($1, $2, 'PLACED', $3, $4, $5)
     RETURNING id, customer_id, restaurant_id, assigned_rider_id, status,
               total_paise, delivery_lat, delivery_lng, created_at, updated_at`,
    [customerId, restaurantId, totalPaise, deliveryLat, deliveryLng],
  );

  const orderRow = orderRows[0];
  const insertedItems = [];

  for (const item of items) {
    const { rows: itemRows } = await client.query(
      `INSERT INTO order_items (order_id, name, quantity, unit_price_paise)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, quantity, unit_price_paise`,
      [orderRow.id, item.name, item.quantity, item.unit_price_paise],
    );
    insertedItems.push(itemRows[0]);
  }

  return mapOrderRow(orderRow, insertedItems);
}

export async function findOrderById(orderId, db = pool) {
  const { rows: orderRows } = await db.query(
    `SELECT id, customer_id, restaurant_id, assigned_rider_id, status,
            total_paise, delivery_lat, delivery_lng, created_at, updated_at
     FROM orders
     WHERE id = $1`,
    [orderId],
  );

  const orderRow = orderRows[0];
  if (!orderRow) {
    return null;
  }

  const { rows: itemRows } = await db.query(
    `SELECT id, name, quantity, unit_price_paise
     FROM order_items
     WHERE order_id = $1
     ORDER BY id ASC`,
    [orderId],
  );

  return mapOrderRow(orderRow, itemRows);
}

export async function findOrderByIdForUpdate(client, orderId) {
  const { rows } = await client.query(
    `SELECT id, customer_id, restaurant_id, assigned_rider_id, status,
            total_paise, delivery_lat, delivery_lng, created_at, updated_at
     FROM orders
     WHERE id = $1
     FOR UPDATE`,
    [orderId],
  );

  return rows[0] ? mapOrderRow(rows[0]) : null;
}

export async function updateOrderStatus(client, orderId, nextStatus) {
  const { rows } = await client.query(
    `UPDATE orders
     SET status = $2,
         updated_at = now()
     WHERE id = $1
     RETURNING id, customer_id, restaurant_id, assigned_rider_id, status,
               total_paise, delivery_lat, delivery_lng, created_at, updated_at`,
    [orderId, nextStatus],
  );

  return mapOrderRow(rows[0]);
}
