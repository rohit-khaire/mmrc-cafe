-- Identify the original anonymous check by its columns, independent of its generated name.
DO $$
DECLARE original_check text;
BEGIN
  SELECT conname INTO STRICT original_check FROM pg_constraint
    WHERE conrelid = 'transactions'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%lapse%'
      AND pg_get_constraintdef(oid) LIKE '%caterer_id IS NULL%';
  EXECUTE format('ALTER TABLE transactions DROP CONSTRAINT %I', original_check);
END $$;
ALTER TABLE transactions ADD CONSTRAINT transactions_caterer_check
  CHECK ((type IN ('allowance', 'lapse', 'adjustment')) = (caterer_id IS NULL));
