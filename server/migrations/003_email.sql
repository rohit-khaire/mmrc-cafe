-- One email address per person, kept with the login.
ALTER TABLE users ADD COLUMN email text;

-- Copies the addresses already on file. One that is used more than once, ignoring case, is left out
-- for everyone who has it, so this can't fail. HR is asked to fix those on the next edit.
WITH addresses AS (
  SELECT user_id, btrim(email) AS email FROM employees WHERE btrim(email) <> ''
  UNION ALL
  SELECT user_id, btrim(email) FROM caterers WHERE btrim(email) <> ''
),
used_once AS (
  SELECT lower(email) AS key FROM addresses GROUP BY lower(email) HAVING count(*) = 1
)
UPDATE users u SET email = a.email
  FROM addresses a JOIN used_once o ON o.key = lower(a.email)
 WHERE u.id = a.user_id;

-- The super admin (HR) may use the same address as their own employee login.
CREATE UNIQUE INDEX users_email_key ON users (lower(email)) WHERE role <> 'super_admin';
