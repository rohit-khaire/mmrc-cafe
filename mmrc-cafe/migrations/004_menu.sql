CREATE TABLE vendors (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL, contact text, phone text, email text);
CREATE TABLE vendor_users (user_id bigint PRIMARY KEY REFERENCES users, vendor_id bigint NOT NULL REFERENCES vendors);
CREATE TABLE items (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, vendor_id bigint NOT NULL REFERENCES vendors,
 name text NOT NULL, category text NOT NULL CHECK (category IN ('FOOD','BEVERAGE')),
 price_paise int NOT NULL CHECK (price_paise > 0), photo_path text,
 approval text NOT NULL DEFAULT 'PENDING' CHECK (approval IN ('PENDING','APPROVED','RETIRED')),
 approved_by bigint REFERENCES users);
CREATE FUNCTION category_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'category is fixed; retire the item'; END $$;
CREATE TRIGGER item_category_fixed BEFORE UPDATE OF category ON items FOR EACH ROW
 WHEN (OLD.approval <> 'PENDING' AND OLD.category <> NEW.category) EXECUTE FUNCTION category_fixed();
GRANT SELECT, INSERT, UPDATE ON vendors, vendor_users, items TO cafe_app;
