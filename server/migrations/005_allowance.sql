-- Food and Tea amounts set by HR, each from the month it starts. Nothing is added here: with no row
-- for a month or earlier, the ALLOWANCE constant in shared applies.
CREATE TABLE allowance_rates (
  effective_month date        PRIMARY KEY CHECK (extract(day FROM effective_month) = 1),
  food_paise      bigint      NOT NULL CHECK (food_paise >= 0),
  tea_paise       bigint      NOT NULL CHECK (tea_paise >= 0),
  set_by          bigint      NOT NULL REFERENCES users ON DELETE RESTRICT,
  created_at      timestamptz NOT NULL
);
