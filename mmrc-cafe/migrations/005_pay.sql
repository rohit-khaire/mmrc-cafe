CREATE TABLE canteens (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL);
INSERT INTO canteens (name) VALUES ('Main canteen');
CREATE TABLE contracts (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, vendor_id bigint NOT NULL REFERENCES vendors,
 canteen_id bigint NOT NULL REFERENCES canteens, starts_at timestamptz NOT NULL DEFAULT now(),
 ends_at timestamptz NOT NULL DEFAULT now() + interval '1 year',
 status text NOT NULL CHECK (status IN ('DRAFT','SCHEDULED','ACTIVE','CLOSING','SUSPENDED','CLOSED')));
CREATE UNIQUE INDEX one_live_contract ON contracts (canteen_id) WHERE status IN ('ACTIVE','CLOSING','SUSPENDED');
CREATE TABLE qr_codes (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, contract_id bigint NOT NULL REFERENCES contracts,
 token text NOT NULL UNIQUE, counter_code text NOT NULL UNIQUE CHECK (length(counter_code) = 6), revoked_at timestamptz);
CREATE TABLE token_counters (contract_id bigint NOT NULL REFERENCES contracts, day date NOT NULL, last_no int NOT NULL,
 PRIMARY KEY (contract_id, day));
CREATE SEQUENCE txn_seq;
CREATE TABLE orders (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 txn_id text NOT NULL UNIQUE DEFAULT 'MC-' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYYMMDD') || '-' || lpad(nextval('txn_seq')::text, 6, '0'),
 token_no int NOT NULL, user_id bigint NOT NULL REFERENCES users, contract_id bigint NOT NULL REFERENCES contracts,
 basket_type text NOT NULL CHECK (basket_type IN ('FOOD','BEVERAGE','MIXED')), status text NOT NULL,
 flagged boolean NOT NULL DEFAULT false, total_paise int NOT NULL CHECK (total_paise > 0), period text NOT NULL,
 served_at timestamptz, created_by bigint NOT NULL REFERENCES users, idempotency_key text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (created_by, idempotency_key));
CREATE TABLE order_items (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, order_id bigint NOT NULL REFERENCES orders,
 item_id bigint NOT NULL REFERENCES items, item_name text NOT NULL, category text NOT NULL,
 unit_price_paise int NOT NULL, qty int NOT NULL CHECK (qty > 0));
ALTER TABLE ledger ADD FOREIGN KEY (order_id) REFERENCES orders;
CREATE TABLE risk_rules (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, measure text NOT NULL,
 channel text NOT NULL DEFAULT 'ANY', at_least int NOT NULL, action text NOT NULL, active boolean NOT NULL DEFAULT true);
INSERT INTO risk_rules (measure, at_least, action) VALUES ('BEV_ORDER',6000,'FLAG'), ('BEV_ORDER',10000,'BLOCK'),
 ('BEV_30MIN',6000,'FLAG'), ('BEV_30MIN',10000,'BLOCK'), ('BEV_DAY',10000,'FLAG'), ('BEV_CUPS',6,'FLAG');
CREATE TABLE payment_attempts (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id bigint NOT NULL REFERENCES users,
 reason_code text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT, INSERT, UPDATE ON canteens, contracts, qr_codes, token_counters, orders TO cafe_app;
GRANT SELECT, INSERT ON order_items, payment_attempts TO cafe_app;
GRANT SELECT ON risk_rules TO cafe_app;
GRANT USAGE ON SEQUENCE txn_seq TO cafe_app;
