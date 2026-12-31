-- The Microsoft 365 account a login was first opened with. Null until then, and in the demo.
ALTER TABLE users ADD COLUMN microsoft_id text;

-- One Microsoft account opens at most one login of each kind (HR has two: employee and super admin).
CREATE UNIQUE INDEX users_microsoft_id_key ON users (role, microsoft_id);
