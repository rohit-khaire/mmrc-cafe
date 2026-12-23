CREATE TABLE users (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 account_type text NOT NULL CHECK (account_type IN ('M365','LOCAL','CATERER')),
 emp_code text UNIQUE, entra_oid text UNIQUE, username text UNIQUE, password_hash text,
 name text NOT NULL, email text UNIQUE, mobile text,
 designation text, department text, cabin text, works_for text,
 pin_hash text, pin_fails int NOT NULL DEFAULT 0, pin_locked_until timestamptz,
 allow_verbal boolean NOT NULL DEFAULT true,
 listed_helpers_only boolean NOT NULL DEFAULT false, away_until timestamptz,
 status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE','ARCHIVED')));
CREATE TABLE user_roles (
 user_id bigint NOT NULL REFERENCES users,
 role text NOT NULL CHECK (role IN ('EMPLOYEE','CATERER','ADMIN','AUDITOR')),
 PRIMARY KEY (user_id, role));
CREATE TABLE sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id bigint NOT NULL REFERENCES users,
 created_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL, device text, revoked_at timestamptz, revoked_reason text);
CREATE UNIQUE INDEX one_active_session ON sessions (user_id) WHERE revoked_at IS NULL;
CREATE TABLE activation_codes (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id bigint NOT NULL REFERENCES users,
 code_hash text NOT NULL, expires_at timestamptz NOT NULL, used_at timestamptz,
 attempts int NOT NULL DEFAULT 0, created_by bigint NOT NULL REFERENCES users);
CREATE TABLE audit_log (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor_id bigint REFERENCES users,
 action text NOT NULL, entity text NOT NULL, entity_id text,
 before_json jsonb, after_json jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE FUNCTION append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER audit_frozen BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_log
 FOR EACH STATEMENT EXECUTE FUNCTION append_only();
DO $$ BEGIN CREATE ROLE cafe_app LOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON users, user_roles, sessions, activation_codes, audit_log TO cafe_app;
REVOKE UPDATE, DELETE ON audit_log FROM cafe_app;
