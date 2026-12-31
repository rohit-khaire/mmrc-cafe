ALTER TABLE employees ADD COLUMN IF NOT EXISTS is_meeting boolean NOT NULL DEFAULT false;

-- Running total spent by each meeting account per caterer (payable by MMRC).
CREATE TABLE meeting_balances (
  employee_id   bigint NOT NULL REFERENCES employees ON DELETE RESTRICT,
  caterer_id    bigint NOT NULL REFERENCES caterers ON DELETE RESTRICT,
  balance_paise bigint NOT NULL DEFAULT 0 CHECK (balance_paise >= 0),
  PRIMARY KEY (employee_id, caterer_id)
);
CREATE INDEX meeting_caterer_idx ON meeting_balances (caterer_id);

-- Replace the two anonymous table-level CHECK constraints on ledger_entries so 'meeting' entries
-- are allowed (positive running total, always linked to a caterer and category).
DO $$
DECLARE
  con record;
BEGIN
  FOR con IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'ledger_entries'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%account%'
       AND pg_get_constraintdef(oid) NOT LIKE '%amount_paise%'
  LOOP
    EXECUTE format('ALTER TABLE ledger_entries DROP CONSTRAINT %I', con.conname);
  END LOOP;
END $$;

ALTER TABLE ledger_entries
  ADD CONSTRAINT ledger_entries_account_check CHECK (
    account = 'outstanding'
    OR (account = 'meeting' AND balance_after_paise >= 0 AND category IS NOT NULL)
    OR (balance_after_paise >= 0 AND category::text = account::text)
  );
ALTER TABLE ledger_entries
  ADD CONSTRAINT ledger_entries_caterer_check CHECK (
    account NOT IN ('outstanding', 'meeting') OR caterer_id IS NOT NULL
  );
