ALTER TABLE payment_requests ADD COLUMN requested_by bigint REFERENCES employees(user_id)
  CHECK (requested_by <> employee_id);
CREATE INDEX payment_requests_sender_idx ON payment_requests (requested_by, id DESC)
  WHERE requested_by IS NOT NULL;
ALTER TYPE txn_type ADD VALUE 'adjustment';
