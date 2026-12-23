CREATE TABLE menu_entries (item_id bigint NOT NULL REFERENCES items, menu_date date NOT NULL,
 price_paise int NOT NULL CHECK (price_paise > 0), available boolean NOT NULL DEFAULT true, PRIMARY KEY (item_id, menu_date));
GRANT SELECT, INSERT, UPDATE ON menu_entries TO cafe_app;
