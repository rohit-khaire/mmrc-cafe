-- One-time correction for the January 2027 schedule. All amounts are in paise.
-- Run inside the migration transaction. Do not rewrite prior ledger entries.
DO $$
DECLARE
  today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  a record;
  delta_food bigint;
  txn bigint;
BEGIN
  IF today_ist NOT BETWEEN DATE '2027-01-01' AND DATE '2027-01-31' THEN RETURN; END IF;
  LOCK TABLE employee_accounts, allowance_settings IN SHARE ROW EXCLUSIVE MODE;
  IF NOT EXISTS (
    SELECT 1 FROM (SELECT * FROM allowance_settings WHERE effective_month <= DATE '2027-01-01'
                   ORDER BY effective_month DESC LIMIT 1) active
    WHERE food_paise = 500000 AND tea_paise = 50000
  ) THEN RETURN; END IF;

  -- Preserve the February schedule, including the inherited rate if no change was scheduled.
  INSERT INTO allowance_settings (effective_month, food_paise, tea_paise)
    VALUES ('2027-02-01', 500000, 50000) ON CONFLICT DO NOTHING;
  INSERT INTO allowance_settings (effective_month, food_paise, tea_paise)
    VALUES ('2027-01-01', 100000, 60000)
    ON CONFLICT (effective_month) DO UPDATE SET food_paise = EXCLUDED.food_paise,
      tea_paise = EXCLUDED.tea_paise, updated_by = NULL, updated_at = now();

  -- Match standard credits only. Preserve custom new-joiner grants and meeting accounts.
  FOR a IN
    SELECT b.*, e.is_sodexo
    FROM employee_accounts b JOIN employees e ON e.user_id = b.employee_id
    JOIN transactions t ON t.employee_id = b.employee_id AND t.type = 'allowance'
      AND t.allowance_month = DATE '2027-01-01' AND t.actor_id IS NULL
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(amount_paise) FILTER (WHERE account = 'food'), 0) AS food,
             sum(amount_paise) FILTER (WHERE account = 'tea') AS tea
      FROM ledger_entries WHERE transaction_id = t.id
    ) credit
    WHERE b.wallet_month = DATE '2027-01-01' AND b.credited_month = b.wallet_month AND NOT e.is_meeting
      AND credit.tea = 50000 AND credit.food = CASE WHEN e.is_sodexo THEN 0 ELSE 500000 END
      AND NOT EXISTS (SELECT 1 FROM transactions prev WHERE prev.employee_id = b.employee_id
        AND prev.type = 'adjustment' AND prev.note = 'January 2027 coupon correction')
  LOOP
    -- MMRC covers any Food already spent beyond the revised allowance.
    delta_food := CASE WHEN a.is_sodexo THEN 0 ELSE -least(400000, a.food_paise) END;
    INSERT INTO transactions (type, employee_id, business_date, note, created_at)
      VALUES ('adjustment', a.employee_id, today_ist, 'January 2027 coupon correction', now())
      RETURNING id INTO txn;
    IF delta_food <> 0 THEN
      INSERT INTO ledger_entries (transaction_id, employee_id, account, category, amount_paise, balance_after_paise, business_date)
        VALUES (txn, a.employee_id, 'food', 'food', delta_food, a.food_paise + delta_food, today_ist);
    END IF;
    INSERT INTO ledger_entries (transaction_id, employee_id, account, category, amount_paise, balance_after_paise, business_date)
      VALUES (txn, a.employee_id, 'tea', 'tea', 10000, a.tea_paise + 10000, today_ist);
    UPDATE employee_accounts SET food_paise = food_paise + delta_food, tea_paise = tea_paise + 10000
      WHERE employee_id = a.employee_id;
  END LOOP;
END $$;
