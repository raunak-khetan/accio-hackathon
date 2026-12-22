CREATE TABLE payments (
  event_id text PRIMARY KEY,
  order_id uuid,
  amount bigint,
  type text,
  status text,
  received_at timestamptz NOT NULL DEFAULT now()
);
