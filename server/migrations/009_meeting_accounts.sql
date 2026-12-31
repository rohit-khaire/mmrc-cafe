-- Meeting refreshment accounts (MD, directors). No wallet money: every order is owed, and MMRC pays it.
ALTER TABLE employees ADD COLUMN is_meeting boolean NOT NULL DEFAULT false;
-- What the refreshments were for. NULL on staff orders, and on a request debited automatically at 7 PM.
ALTER TABLE orders ADD COLUMN meeting_name text;
