CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text,
  role text NOT NULL CHECK (role IN ('customer', 'restaurant', 'rider', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE customers (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  full_name text,
  phone text,
  default_lat double precision CHECK (default_lat IS NULL OR default_lat BETWEEN -90 AND 90),
  default_lng double precision CHECK (default_lng IS NULL OR default_lng BETWEEN -180 AND 180)
);

CREATE TABLE restaurants (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  name text NOT NULL,
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180)
);

CREATE TABLE riders (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  capacity integer NOT NULL DEFAULT 1 CHECK (capacity > 0)
);

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers (user_id),
  restaurant_id uuid NOT NULL REFERENCES restaurants (user_id),
  assigned_rider_id uuid REFERENCES riders (user_id),
  status text NOT NULL DEFAULT 'PLACED'
    CHECK (status IN ('PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED')),
  total_paise bigint NOT NULL CHECK (total_paise >= 0),
  delivery_lat double precision NOT NULL CHECK (delivery_lat BETWEEN -90 AND 90),
  delivery_lng double precision NOT NULL CHECK (delivery_lng BETWEEN -180 AND 180),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  name text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price_paise bigint NOT NULL CHECK (unit_price_paise >= 0)
);

CREATE TABLE order_events (
  id bigserial PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users (id),
  from_status text CHECK (
    from_status IS NULL OR
    from_status IN ('PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED')
  ),
  to_status text NOT NULL
    CHECK (to_status IN ('PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED')),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE idempotency_keys (
  customer_id uuid NOT NULL REFERENCES customers (user_id) ON DELETE CASCADE,
  key text NOT NULL,
  request_hash text NOT NULL,
  order_id uuid REFERENCES orders (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, key)
);

CREATE TABLE offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  rider_id uuid NOT NULL REFERENCES riders (user_id),
  status text NOT NULL CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED')),
  offered_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  responded_at timestamptz
);

CREATE UNIQUE INDEX offers_one_accepted_per_order
  ON offers (order_id)
  WHERE status = 'ACCEPTED';

CREATE UNIQUE INDEX offers_one_pending_per_order
  ON offers (order_id)
  WHERE status = 'PENDING';

CREATE INDEX orders_customer_created_at_idx
  ON orders (customer_id, created_at DESC);

CREATE INDEX offers_rider_status_idx
  ON offers (rider_id, status);
