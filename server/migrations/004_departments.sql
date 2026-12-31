-- Renames departments typed before the official list to the official spelling.
-- Matches like officialDepartment() in shared: capitals, spaces and hyphens are ignored and the
-- whole name must match. Anything else is left as it is.
WITH official (name, other) AS (
  SELECT name, name FROM unnest(ARRAY[
    'Administration', 'Finance', 'Planning', 'Projects', 'Systems', 'Systems/O&M', 'Vigilance',
    'Outsource Agency Staff (HR)', 'Maintenance Staff (Vendor)', 'IT & ERP Agency Staff (IT)',
    'House-Keeping Agency', 'Security', 'Others']) AS name
  UNION ALL VALUES
    ('Maintenance Staff (Vendor)', 'Maintainance Staff (Vendor)'),
    ('Others', 'Auditor'), ('Others', 'Auditors'), ('Others', 'Intern'), ('Others', 'Interns')
)
UPDATE employees e SET department = o.name
  FROM official o
 WHERE lower(regexp_replace(e.department, '[\s-]', '', 'g')) = lower(regexp_replace(o.other, '[\s-]', '', 'g'))
   AND e.department <> o.name;
