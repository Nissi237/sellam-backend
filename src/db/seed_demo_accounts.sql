-- -----------------------------------------------------------------------------
-- Illustration accounts (idempotent). Password for all three: demo1234
--   buyer@sellam.cm      individual_buyer
--   seller@sellam.cm     seller (with a linked wallet + sample listings)
--   corporate@sellam.cm  corporate_buyer (with a business profile)
-- Re-runnable: each INSERT is guarded by NOT EXISTS.
-- -----------------------------------------------------------------------------
INSERT INTO users (role, full_name, email, phone, password_hash)
SELECT 'individual_buyer', 'Awa Demo (Acheteuse)', 'buyer@sellam.cm', '237650000001',
       crypt('demo1234', gen_salt('bf'))
WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'buyer@sellam.cm');

INSERT INTO users (role, full_name, email, phone, password_hash)
SELECT 'seller', 'Boris Demo (Vendeur)', 'seller@sellam.cm', '237650000002',
       crypt('demo1234', gen_salt('bf'))
WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'seller@sellam.cm');

INSERT INTO users (role, full_name, email, phone, password_hash)
SELECT 'corporate_buyer', 'Étoile SARL (Achat pro)', 'corporate@sellam.cm', '237650000003',
       crypt('demo1234', gen_salt('bf'))
WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'corporate@sellam.cm');

-- Corporate business profile
INSERT INTO corporate_profiles (user_id, business_name, business_type)
SELECT u.id, 'Étoile SARL', 'Grossiste'
FROM users u WHERE u.email = 'corporate@sellam.cm'
  AND NOT EXISTS (SELECT 1 FROM corporate_profiles c WHERE c.user_id = u.id);

-- Default Mobile Money wallets
INSERT INTO mobile_money_accounts (user_id, provider, momo_number, is_default)
SELECT u.id, 'MTN MoMo', '650000001', true
FROM users u WHERE u.email = 'buyer@sellam.cm'
  AND NOT EXISTS (SELECT 1 FROM mobile_money_accounts m WHERE m.user_id = u.id);

INSERT INTO mobile_money_accounts (user_id, provider, momo_number, is_default)
SELECT u.id, 'MTN MoMo', '650000002', true
FROM users u WHERE u.email = 'seller@sellam.cm'
  AND NOT EXISTS (SELECT 1 FROM mobile_money_accounts m WHERE m.user_id = u.id);

INSERT INTO mobile_money_accounts (user_id, provider, momo_number, is_default)
SELECT u.id, 'Orange Money', '690000003', true
FROM users u WHERE u.email = 'corporate@sellam.cm'
  AND NOT EXISTS (SELECT 1 FROM mobile_money_accounts m WHERE m.user_id = u.id);

-- Sample listings for the demo seller
INSERT INTO products (seller_id, name, category, unit, price, quantity_available, quality_grade, market, description, photo_url)
SELECT u.id, 'Plantains mûrs', 'Fruits & légumes', 'régime', 2500, 20, 'A', 'Marché Mokolo',
       'Plantains bien mûrs, parfaits pour le plantain frit.',
       'https://images.unsplash.com/photo-1603052875302-d376b7c0638a?w=400'
FROM users u WHERE u.email = 'seller@sellam.cm'
  AND NOT EXISTS (SELECT 1 FROM products p WHERE p.seller_id = u.id AND p.name = 'Plantains mûrs');

INSERT INTO products (seller_id, name, category, unit, price, quantity_available, quality_grade, market, description, photo_url)
SELECT u.id, 'Sac de riz 25 kg', 'Provisions', 'sac', 18000, 15, 'A', 'Marché Central',
       'Riz parfumé, sac de 25 kg.',
       'https://images.unsplash.com/photo-1586201375761-83865001e31c?w=400'
FROM users u WHERE u.email = 'seller@sellam.cm'
  AND NOT EXISTS (SELECT 1 FROM products p WHERE p.seller_id = u.id AND p.name = 'Sac de riz 25 kg');
