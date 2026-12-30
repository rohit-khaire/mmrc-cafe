ALTER TABLE orders ADD COLUMN delivered_by_id bigint REFERENCES users ON DELETE RESTRICT;
