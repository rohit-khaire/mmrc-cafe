ALTER TABLE employees
ADD COLUMN IF NOT EXISTS helper_names text[]
NOT NULL DEFAULT '{}';

ALTER TABLE payment_requests
ADD COLUMN IF NOT EXISTS peon_name text;

ALTER TABLE orders
ADD COLUMN IF NOT EXISTS delivered_by_role user_role;
