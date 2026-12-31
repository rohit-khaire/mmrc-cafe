-- Ensure employee emails are unique (case-insensitive) so Microsoft 365 SSO always resolves to one employee.
-- Meeting accounts are excluded so a coordinator/shared email can still receive meeting notifications.
CREATE UNIQUE INDEX employees_email_key ON employees (lower(email)) WHERE email IS NOT NULL AND NOT is_meeting;
