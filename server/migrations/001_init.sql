-- MMRC Café schema.
-- Money is whole paise in bigint columns. Business dates are India time (Asia/Kolkata).

CREATE TYPE user_role       AS ENUM ('employee', 'caterer', 'super_admin');
CREATE TYPE category        AS ENUM ('food', 'tea');
CREATE TYPE account_kind    AS ENUM ('food', 'tea', 'outstanding');
CREATE TYPE txn_type        AS ENUM ('allowance', 'lapse', 'order', 'counter', 'request', 'auto_debit', 'refund', 'collection');
CREATE TYPE meal            AS ENUM ('breakfast', 'lunch', 'snacks', 'all_day');
CREATE TYPE order_source    AS ENUM ('cabin', 'counter', 'request');
CREATE TYPE order_status    AS ENUM ('placed', 'out_for_delivery', 'delivered', 'completed', 'cancelled');
CREATE TYPE request_status  AS ENUM ('pending', 'accepted', 'declined', 'auto_debited', 'withdrawn');
CREATE TYPE change_kind     AS ENUM ('add', 'edit', 'remove');
CREATE TYPE approval_status AS ENUM ('pending', 'approved', 'rejected');
CREATE TYPE email_status    AS ENUM ('pending', 'sent', 'failed');

-- ---------------------------------------------------------------- people

CREATE TABLE users (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  role                 user_role   NOT NULL,
  username             text        NOT NULL CHECK (username = btrim(username) AND username <> ''),
  password_hash        text        NOT NULL,
  must_change_password boolean     NOT NULL DEFAULT false,
  is_active            boolean     NOT NULL DEFAULT true,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_username_key ON users (lower(username));

CREATE TABLE employees (
  user_id         bigint  PRIMARY KEY REFERENCES users ON DELETE RESTRICT,
  name            text    NOT NULL,
  employee_code   text,                       -- optional: peons have no employee ID
  designation     text    NOT NULL DEFAULT '',
  department      text    NOT NULL DEFAULT '',
  email           text,
  is_sodexo       boolean NOT NULL DEFAULT false,
  last_deliver_to text
);
CREATE UNIQUE INDEX employees_code_key ON employees (lower(employee_code)) WHERE employee_code IS NOT NULL;

CREATE TABLE caterers (
  user_id        bigint PRIMARY KEY REFERENCES users ON DELETE RESTRICT,
  business_name  text NOT NULL,
  contact_person text NOT NULL DEFAULT '',
  phone          text NOT NULL DEFAULT '',
  email          text,
  qr_token       text NOT NULL UNIQUE
);

-- ---------------------------------------------------------------- login

CREATE TABLE sessions (
  token_hash bytea       PRIMARY KEY,
  user_id    bigint      NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE captchas (
  id         uuid        PRIMARY KEY,
  answer     text        NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE login_attempts (
  key        text        PRIMARY KEY,
  failures   integer     NOT NULL,
  expires_at timestamptz NOT NULL
);

-- ---------------------------------------------------------------- menu

CREATE TABLE menu_items (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  caterer_id  bigint   NOT NULL REFERENCES caterers ON DELETE RESTRICT,
  name        text     NOT NULL,
  category    category NOT NULL,
  price_paise bigint   NOT NULL CHECK (price_paise > 0),
  is_active   boolean  NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX menu_items_name_key ON menu_items (caterer_id, lower(name)) WHERE is_active;

CREATE TABLE menu_requests (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  caterer_id      bigint          NOT NULL REFERENCES caterers ON DELETE RESTRICT,
  kind            change_kind     NOT NULL,
  item_id         bigint          REFERENCES menu_items ON DELETE RESTRICT,
  name            text            NOT NULL,
  category        category        NOT NULL,
  price_paise     bigint          NOT NULL CHECK (price_paise > 0),
  status          approval_status NOT NULL DEFAULT 'pending',
  decision_reason text,
  decided_by      bigint          REFERENCES users ON DELETE RESTRICT,
  decided_at      timestamptz,
  created_at      timestamptz     NOT NULL,
  CHECK ((kind = 'add') = (item_id IS NULL) OR status = 'approved')
);
CREATE UNIQUE INDEX menu_requests_one_pending ON menu_requests (item_id) WHERE status = 'pending' AND item_id IS NOT NULL;
CREATE INDEX menu_requests_caterer_idx ON menu_requests (caterer_id, id DESC);

CREATE TABLE daily_menus (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  caterer_id bigint  NOT NULL REFERENCES caterers ON DELETE RESTRICT,
  menu_date  date    NOT NULL,
  is_open    boolean NOT NULL DEFAULT false,
  UNIQUE (caterer_id, menu_date)
);

CREATE TABLE daily_menu_items (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  daily_menu_id bigint   NOT NULL REFERENCES daily_menus ON DELETE RESTRICT,
  item_id       bigint   NOT NULL REFERENCES menu_items ON DELETE RESTRICT,
  meal          meal     NOT NULL,
  name          text     NOT NULL,
  category      category NOT NULL,
  price_paise   bigint   NOT NULL CHECK (price_paise > 0),   -- fixed for the day
  is_available  boolean  NOT NULL DEFAULT true,
  UNIQUE (daily_menu_id, item_id, meal),
  CHECK ((category = 'tea') = (meal = 'all_day'))
);

-- ---------------------------------------------------------------- orders

CREATE TABLE orders (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  caterer_id    bigint       NOT NULL REFERENCES caterers ON DELETE RESTRICT,
  employee_id   bigint       NOT NULL REFERENCES employees ON DELETE RESTRICT,
  source        order_source NOT NULL,
  status        order_status NOT NULL,
  food_paise    bigint       NOT NULL CHECK (food_paise >= 0),
  tea_paise     bigint       NOT NULL CHECK (tea_paise >= 0),
  deliver_to    text,
  cancel_reason text,
  placed_at     timestamptz  NOT NULL,
  dispatched_at timestamptz,
  delivered_at  timestamptz,
  cancelled_at  timestamptz,
  CHECK (food_paise + tea_paise > 0),
  -- Only cabin orders are delivered or cancelled. Counter payments and peon requests are final.
  CHECK ((source = 'cabin') = (status <> 'completed')),
  CHECK ((status = 'cancelled') = (cancel_reason IS NOT NULL))
);
CREATE INDEX orders_employee_idx ON orders (employee_id, id DESC);
CREATE INDEX orders_caterer_idx ON orders (caterer_id, id DESC);
CREATE INDEX orders_open_idx ON orders (caterer_id) WHERE status IN ('placed', 'out_for_delivery');

CREATE TABLE order_items (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id         bigint   NOT NULL REFERENCES orders ON DELETE RESTRICT,
  item_id          bigint   NOT NULL REFERENCES menu_items ON DELETE RESTRICT,
  name             text     NOT NULL,
  category         category NOT NULL,
  unit_price_paise bigint   NOT NULL CHECK (unit_price_paise > 0),
  quantity         integer  NOT NULL CHECK (quantity BETWEEN 1 AND 99)
);
CREATE INDEX order_items_order_idx ON order_items (order_id);

CREATE TABLE payment_requests (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  caterer_id     bigint         NOT NULL REFERENCES caterers ON DELETE RESTRICT,
  employee_id    bigint         NOT NULL REFERENCES employees ON DELETE RESTRICT,
  status         request_status NOT NULL DEFAULT 'pending',
  due_at         timestamptz    NOT NULL,
  modify_reason  text,
  decline_reason text,
  order_id       bigint         UNIQUE REFERENCES orders ON DELETE RESTRICT,
  client_key     uuid           NOT NULL,
  created_at     timestamptz    NOT NULL,
  resolved_at    timestamptz,
  UNIQUE (caterer_id, client_key),
  CHECK ((status IN ('accepted', 'auto_debited')) = (order_id IS NOT NULL)),
  CHECK ((status = 'declined') = (decline_reason IS NOT NULL)),
  CHECK ((status = 'pending') = (resolved_at IS NULL))
);
CREATE INDEX payment_requests_due_idx ON payment_requests (due_at) WHERE status = 'pending';
CREATE INDEX payment_requests_employee_idx ON payment_requests (employee_id, id DESC);
CREATE INDEX payment_requests_caterer_idx ON payment_requests (caterer_id, id DESC);

CREATE TABLE payment_request_items (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id        bigint   NOT NULL REFERENCES payment_requests ON DELETE RESTRICT,
  item_id           bigint   NOT NULL REFERENCES menu_items ON DELETE RESTRICT,
  name              text     NOT NULL,
  category          category NOT NULL,
  unit_price_paise  bigint   NOT NULL CHECK (unit_price_paise > 0),
  original_quantity integer  NOT NULL CHECK (original_quantity BETWEEN 1 AND 99),
  quantity          integer  NOT NULL CHECK (quantity BETWEEN 0 AND 99)
);
CREATE INDEX payment_request_items_request_idx ON payment_request_items (request_id);

-- ---------------------------------------------------------------- money

-- One row per employee. Locking this row is what makes payments by one employee queue up.
CREATE TABLE employee_accounts (
  employee_id    bigint PRIMARY KEY REFERENCES employees ON DELETE RESTRICT,
  food_paise     bigint NOT NULL DEFAULT 0 CHECK (food_paise >= 0),
  tea_paise      bigint NOT NULL DEFAULT 0 CHECK (tea_paise >= 0),
  wallet_month   date   NOT NULL CHECK (extract(day FROM wallet_month) = 1),   -- month the balances belong to
  credited_month date   CHECK (extract(day FROM credited_month) = 1)           -- last month an allowance was given
);
CREATE INDEX employee_accounts_month_idx ON employee_accounts (wallet_month, credited_month);

-- What the employee owes the caterer. Below zero means the caterer owes the employee a credit.
CREATE TABLE outstanding_balances (
  employee_id   bigint NOT NULL REFERENCES employees ON DELETE RESTRICT,
  caterer_id    bigint NOT NULL REFERENCES caterers ON DELETE RESTRICT,
  balance_paise bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (employee_id, caterer_id)
);
CREATE INDEX outstanding_caterer_idx ON outstanding_balances (caterer_id);

CREATE TABLE transactions (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  type            txn_type    NOT NULL,
  employee_id     bigint      NOT NULL REFERENCES employees ON DELETE RESTRICT,
  caterer_id      bigint      REFERENCES caterers ON DELETE RESTRICT,
  order_id        bigint      REFERENCES orders ON DELETE RESTRICT,
  actor_id        bigint      REFERENCES users ON DELETE RESTRICT,   -- NULL means the system did it
  business_date   date        NOT NULL,
  allowance_month date,
  client_key      uuid,
  note            text,
  created_at      timestamptz NOT NULL,
  CHECK ((type = 'allowance') = (allowance_month IS NOT NULL)),
  CHECK ((type IN ('allowance', 'lapse')) = (caterer_id IS NULL)),
  CHECK ((type IN ('order', 'counter', 'request', 'auto_debit', 'refund')) = (order_id IS NOT NULL))
);
CREATE UNIQUE INDEX transactions_one_allowance ON transactions (employee_id, allowance_month) WHERE type = 'allowance';
CREATE UNIQUE INDEX transactions_client_key    ON transactions (actor_id, client_key) WHERE client_key IS NOT NULL;
CREATE UNIQUE INDEX transactions_one_payment   ON transactions (order_id) WHERE type IN ('order', 'counter', 'request', 'auto_debit');
CREATE UNIQUE INDEX transactions_one_refund    ON transactions (order_id) WHERE type = 'refund';
CREATE INDEX transactions_employee_idx ON transactions (employee_id, id DESC);
CREATE INDEX transactions_caterer_idx  ON transactions (caterer_id, id DESC);
CREATE INDEX transactions_date_idx     ON transactions (business_date, id);

CREATE TABLE ledger_entries (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transaction_id      bigint       NOT NULL REFERENCES transactions ON DELETE RESTRICT,
  employee_id         bigint       NOT NULL REFERENCES employees ON DELETE RESTRICT,
  caterer_id          bigint       REFERENCES caterers ON DELETE RESTRICT,
  account             account_kind NOT NULL,
  category            category,                                    -- NULL only when outstanding is collected
  amount_paise        bigint       NOT NULL CHECK (amount_paise <> 0),
  balance_after_paise bigint       NOT NULL,
  business_date       date         NOT NULL,
  CHECK (account = 'outstanding' OR (balance_after_paise >= 0 AND category::text = account::text)),
  CHECK (account <> 'outstanding' OR caterer_id IS NOT NULL)
);
CREATE INDEX ledger_transaction_idx ON ledger_entries (transaction_id);
CREATE INDEX ledger_employee_idx    ON ledger_entries (employee_id, account);
CREATE INDEX ledger_date_idx        ON ledger_entries (business_date, caterer_id);

CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: add a correcting entry instead', TG_TABLE_NAME;
END $$;

CREATE TRIGGER transactions_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON transactions
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();
CREATE TRIGGER ledger_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

-- ---------------------------------------------------------------- system

CREATE TABLE email_outbox (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  to_email        text         NOT NULL,
  subject         text         NOT NULL,
  body            text         NOT NULL,
  status          email_status NOT NULL DEFAULT 'pending',
  attempts        integer      NOT NULL DEFAULT 0,
  next_attempt_at timestamptz  NOT NULL,
  last_error      text,
  created_at      timestamptz  NOT NULL,
  sent_at         timestamptz
);
CREATE INDEX email_due_idx ON email_outbox (next_attempt_at) WHERE status = 'pending';

CREATE TABLE balance_checks (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  business_date    date        NOT NULL,
  ran_at           timestamptz NOT NULL,
  accounts_checked integer     NOT NULL,
  mismatches       integer     NOT NULL,
  details          jsonb       NOT NULL DEFAULT '[]'
);

CREATE TABLE audit_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id   bigint      NOT NULL REFERENCES users ON DELETE RESTRICT,
  action     text        NOT NULL,
  entity_id  bigint      NOT NULL,
  details    jsonb       NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL
);
