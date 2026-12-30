-- Monthly wallet allowance history. Each row applies from effective_month ('YYYY-MM-01') onwards
-- until a newer effective_month supersedes it. If no row applies, the default is ₹1,000 Food / ₹600 Tea.
CREATE TABLE allowance_settings (
  effective_month date        PRIMARY KEY CHECK (extract(day FROM effective_month) = 1),
  food_paise      bigint      NOT NULL CHECK (food_paise >= 0),
  tea_paise       bigint      NOT NULL CHECK (tea_paise >= 0),
  updated_by      bigint      REFERENCES users ON DELETE RESTRICT,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
