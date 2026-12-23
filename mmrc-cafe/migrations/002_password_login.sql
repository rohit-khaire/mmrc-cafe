ALTER TABLE users ADD COLUMN must_change boolean NOT NULL DEFAULT false,
 ADD COLUMN pw_fails int NOT NULL DEFAULT 0, ADD COLUMN pw_locked_until timestamptz;
