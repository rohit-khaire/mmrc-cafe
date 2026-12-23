CREATE TABLE plans (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL UNIQUE);
CREATE TABLE plan_amounts (plan_id bigint NOT NULL REFERENCES plans,
 category text NOT NULL CHECK (category IN ('FOOD','BEVERAGE')), from_period text NOT NULL,
 amount_paise int NOT NULL CHECK (amount_paise >= 0), PRIMARY KEY (plan_id, category, from_period));
CREATE TABLE employee_plans (user_id bigint NOT NULL REFERENCES users, from_period text NOT NULL,
 plan_id bigint NOT NULL REFERENCES plans, PRIMARY KEY (user_id, from_period));
CREATE TABLE wallets (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id bigint NOT NULL REFERENCES users, category text NOT NULL CHECK (category IN ('FOOD','BEVERAGE')),
 period text NOT NULL, allocated_paise int NOT NULL, balance_paise int NOT NULL,
 reserved_paise int NOT NULL DEFAULT 0, UNIQUE (user_id, period, category),
 CHECK (balance_paise >= 0 AND reserved_paise >= 0 AND reserved_paise <= balance_paise));
CREATE TABLE ledger (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 wallet_id bigint NOT NULL REFERENCES wallets, order_id bigint,
 entry_type text NOT NULL CHECK (entry_type IN ('ALLOCATION','DEBIT','REFUND','ADJUSTMENT','LAPSE','CARRY')),
 amount_paise int NOT NULL, balance_after_paise int NOT NULL, actor_id bigint REFERENCES users,
 reason text, created_at timestamptz NOT NULL DEFAULT now());
INSERT INTO plans (name) VALUES ('Standard'), ('Sodexo / Pluxee');
INSERT INTO plan_amounts SELECT id, c, '2000-01', v FROM plans JOIN (VALUES
 ('Standard','FOOD',100000), ('Standard','BEVERAGE',60000), ('Sodexo / Pluxee','BEVERAGE',60000)) x(n,c,v) ON n = name;
CREATE TRIGGER ledger_frozen BEFORE UPDATE OR DELETE OR TRUNCATE ON ledger
 FOR EACH STATEMENT EXECUTE FUNCTION append_only();
GRANT SELECT, INSERT, UPDATE, DELETE ON plans, plan_amounts, employee_plans, wallets, ledger TO cafe_app;
REVOKE UPDATE, DELETE ON ledger FROM cafe_app;
