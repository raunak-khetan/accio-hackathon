import { withTx } from '../config/db.js';

export async function bulkInsertActors({
  riderEmails,
  riderCapacities,
  restaurantEmails,
  restaurantNames,
  restaurantLats,
  restaurantLngs,
  customerEmails,
  customerNames,
  customerLats,
  customerLngs,
}) {
  return withTx(async (client) => {
    let riders = [];
    if (riderEmails.length > 0) {
      const { rows: riderUsers } = await client.query(
        `INSERT INTO users (email, role)
         SELECT email, 'rider'
         FROM unnest($1::text[]) AS email
         RETURNING id, role`,
        [riderEmails],
      );

      const riderIds = riderUsers.map((u) => u.id);
      await client.query(
        `INSERT INTO riders (user_id, capacity)
         SELECT user_id, capacity
         FROM unnest($1::uuid[], $2::int[]) AS t(user_id, capacity)`,
        [riderIds, riderCapacities],
      );

      riders = riderUsers.map((u, idx) => ({
        id: u.id,
        role: u.role,
        capacity: riderCapacities[idx],
      }));
    }

    let restaurants = [];
    if (restaurantEmails.length > 0) {
      const { rows: restUsers } = await client.query(
        `INSERT INTO users (email, role)
         SELECT email, 'restaurant'
         FROM unnest($1::text[]) AS email
         RETURNING id, role`,
        [restaurantEmails],
      );

      const restIds = restUsers.map((u) => u.id);
      await client.query(
        `INSERT INTO restaurants (user_id, name, lat, lng)
         SELECT user_id, name, lat, lng
         FROM unnest($1::uuid[], $2::text[], $3::double precision[], $4::double precision[])
           AS t(user_id, name, lat, lng)`,
        [restIds, restaurantNames, restaurantLats, restaurantLngs],
      );

      restaurants = restUsers.map((u) => ({
        id: u.id,
        role: u.role,
      }));
    }

    let customers = [];
    if (customerEmails.length > 0) {
      const { rows: custUsers } = await client.query(
        `INSERT INTO users (email, role)
         SELECT email, 'customer'
         FROM unnest($1::text[]) AS email
         RETURNING id, role`,
        [customerEmails],
      );

      const custIds = custUsers.map((u) => u.id);
      await client.query(
        `INSERT INTO customers (user_id, full_name, default_lat, default_lng)
         SELECT user_id, full_name, default_lat, default_lng
         FROM unnest($1::uuid[], $2::text[], $3::double precision[], $4::double precision[])
           AS t(user_id, full_name, default_lat, default_lng)`,
        [custIds, customerNames, customerLats, customerLngs],
      );

      customers = custUsers.map((u) => ({
        id: u.id,
        role: u.role,
      }));
    }

    return { riders, restaurants, customers };
  });
}
