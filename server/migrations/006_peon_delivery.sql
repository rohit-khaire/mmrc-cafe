-- Part 4. Helper names each employee saves, the peon who collected a caterer's request, and who
-- marked an order delivered. Older rows keep NULL.
ALTER TABLE employees ADD COLUMN helper_names text[] NOT NULL DEFAULT '{}';
ALTER TABLE payment_requests ADD COLUMN peon_name text;
ALTER TABLE orders ADD COLUMN delivered_by_role user_role;
