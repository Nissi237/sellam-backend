-- =============================================================================
-- Sellam — demo seed data (idempotent). Creates a few sellers and migrates the
-- frontend's mock catalog into the DB so Browse shows real data.
-- Run:  PGCLIENTENCODING=UTF8 psql "$DATABASE_URL" -f src/db/seed.sql
-- =============================================================================

-- Sellers (login not needed for demo browsing; password can be set later).
INSERT INTO users (role, full_name, phone, email, language_pref) VALUES
  ('seller', 'Mama Ngozi',              '+237690000101', 'mama.ngozi@sellam.cm',   'fr'),
  ('seller', 'Etoundi Fresh Produce',   '+237690000102', 'etoundi@sellam.cm',      'fr'),
  ('seller', 'Vivres Deido',            '+237690000103', 'vivres.deido@sellam.cm', 'fr'),
  ('seller', 'Chez Beatrice Textiles',  '+237690000104', 'beatrice@sellam.cm',     'fr')
ON CONFLICT (email) DO NOTHING;

-- Seller profiles (verification + trust score).
INSERT INTO seller_profiles (user_id, market_name, stall_location, verification_status, trust_score)
SELECT id, 'Marché Central', 'Étal 12', 'verified', 4.6 FROM users WHERE email = 'mama.ngozi@sellam.cm'
ON CONFLICT (user_id) DO UPDATE
  SET market_name = EXCLUDED.market_name, verification_status = EXCLUDED.verification_status, trust_score = EXCLUDED.trust_score;

INSERT INTO seller_profiles (user_id, market_name, stall_location, verification_status, trust_score)
SELECT id, 'Marché Congo', 'Étal 4', 'verified', 4.3 FROM users WHERE email = 'etoundi@sellam.cm'
ON CONFLICT (user_id) DO UPDATE
  SET market_name = EXCLUDED.market_name, verification_status = EXCLUDED.verification_status, trust_score = EXCLUDED.trust_score;

INSERT INTO seller_profiles (user_id, market_name, stall_location, verification_status, trust_score)
SELECT id, 'Marché Dakar (Deido)', 'Étal 21', 'pending', 0 FROM users WHERE email = 'vivres.deido@sellam.cm'
ON CONFLICT (user_id) DO UPDATE
  SET market_name = EXCLUDED.market_name, verification_status = EXCLUDED.verification_status, trust_score = EXCLUDED.trust_score;

INSERT INTO seller_profiles (user_id, market_name, stall_location, verification_status, trust_score)
SELECT id, 'Marché Sandaga (Akwa)', 'Étal 7', 'verified', 4.8 FROM users WHERE email = 'beatrice@sellam.cm'
ON CONFLICT (user_id) DO UPDATE
  SET market_name = EXCLUDED.market_name, verification_status = EXCLUDED.verification_status, trust_score = EXCLUDED.trust_score;

-- Products (guarded so re-running doesn't duplicate).
INSERT INTO products (seller_id, name, category, unit, price, bulk_price_tiers, quantity_available, quality_grade, photo_url, description, market)
SELECT u.id, 'Plantains mûrs', 'Fruits & légumes', 'bassine', 3500,
  '[{"minQuantity":5,"price":3200},{"minQuantity":10,"price":2900}]'::jsonb,
  12, 'A', 'https://images.unsplash.com/photo-1603833665858-e61a9b3d3a99?w=800',
  'Plantains mûrs, récoltés cette semaine dans la région du Littoral. Idéal pour la friture ou le kwacoco.',
  'Marché Central'
FROM users u WHERE u.email = 'mama.ngozi@sellam.cm'
AND NOT EXISTS (SELECT 1 FROM products p WHERE p.seller_id = u.id AND p.name = 'Plantains mûrs');

INSERT INTO products (seller_id, name, category, unit, price, bulk_price_tiers, quantity_available, quality_grade, photo_url, description, market)
SELECT u.id, 'Tomates fraîches', 'Fruits & légumes', 'kg', 800,
  '[]'::jsonb,
  40, 'A', 'https://images.unsplash.com/photo-1592924357228-91a4daadcfea?w=800',
  'Tomates bien mûres, parfaites pour sauces et ndolé. Arrivage quotidien.',
  'Marché Congo'
FROM users u WHERE u.email = 'etoundi@sellam.cm'
AND NOT EXISTS (SELECT 1 FROM products p WHERE p.seller_id = u.id AND p.name = 'Tomates fraîches');

INSERT INTO products (seller_id, name, category, unit, price, bulk_price_tiers, quantity_available, quality_grade, photo_url, description, market)
SELECT u.id, 'Riz local (sac 25kg)', 'Provisions', 'sac', 18000,
  '[{"minQuantity":3,"price":17000},{"minQuantity":10,"price":15500}]'::jsonb,
  8, NULL, 'https://images.unsplash.com/photo-1586201375761-83865001e31c?w=800',
  'Riz local cultivé dans la région, sac de 25kg. Idéal pour restaurants et grandes familles.',
  'Marché Dakar (Deido)'
FROM users u WHERE u.email = 'vivres.deido@sellam.cm'
AND NOT EXISTS (SELECT 1 FROM products p WHERE p.seller_id = u.id AND p.name = 'Riz local (sac 25kg)');

INSERT INTO products (seller_id, name, category, unit, price, bulk_price_tiers, quantity_available, quality_grade, photo_url, description, market)
SELECT u.id, 'Pagne wax 6 yards', 'Textiles', 'pièce', 12000,
  '[]'::jsonb,
  5, NULL, 'https://images.unsplash.com/photo-1618886614638-80e3c103d31a?w=800',
  'Pagne wax authentique, 6 yards, motifs variés disponibles sur demande.',
  'Marché Sandaga (Akwa)'
FROM users u WHERE u.email = 'beatrice@sellam.cm'
AND NOT EXISTS (SELECT 1 FROM products p WHERE p.seller_id = u.id AND p.name = 'Pagne wax 6 yards');

-- -----------------------------------------------------------------------------
-- Additional catalogue products, marked sponsored so they surface in the Home
-- "Popular products" panel. photo_url is left NULL so the app shows an on-theme
-- market illustration keyed on the product name (see productImage.ts).
-- -----------------------------------------------------------------------------
INSERT INTO products (seller_id, name, category, unit, price, bulk_price_tiers, quantity_available, quality_grade, photo_url, description, market, is_sponsored, sponsored_until)
SELECT u.id, 'Poisson frais du jour', 'Provisions', 'kg', 3000,
  '[{"minQuantity":5,"price":2800}]'::jsonb, 30, 'A', NULL,
  'Poisson frais pêché du jour, idéal pour le poisson braisé.', 'Marché du Poisson (Deido)',
  true, now() + interval '90 days'
FROM users u WHERE u.email = 'vivres.deido@sellam.cm'
AND NOT EXISTS (SELECT 1 FROM products p WHERE p.seller_id = u.id AND p.name = 'Poisson frais du jour');

INSERT INTO products (seller_id, name, category, unit, price, bulk_price_tiers, quantity_available, quality_grade, photo_url, description, market, is_sponsored, sponsored_until)
SELECT u.id, 'Crevettes séchées', 'Provisions', 'kg', 5000,
  '[]'::jsonb, 15, 'A', NULL,
  'Crevettes séchées savoureuses, parfaites pour le ndolé et les sauces.', 'Marché du Poisson (Deido)',
  true, now() + interval '90 days'
FROM users u WHERE u.email = 'vivres.deido@sellam.cm'
AND NOT EXISTS (SELECT 1 FROM products p WHERE p.seller_id = u.id AND p.name = 'Crevettes séchées');

INSERT INTO products (seller_id, name, category, unit, price, bulk_price_tiers, quantity_available, quality_grade, photo_url, description, market, is_sponsored, sponsored_until)
SELECT u.id, 'Plantains verts', 'Fruits & légumes', 'régime', 2500,
  '[{"minQuantity":5,"price":2300}]'::jsonb, 25, 'A', NULL,
  'Plantains verts fraîchement récoltés, idéals pour le plantain frit ou pilé.', 'Marché Mokolo',
  true, now() + interval '90 days'
FROM users u WHERE u.email = 'mama.ngozi@sellam.cm'
AND NOT EXISTS (SELECT 1 FROM products p WHERE p.seller_id = u.id AND p.name = 'Plantains verts');

INSERT INTO products (seller_id, name, category, unit, price, bulk_price_tiers, quantity_available, quality_grade, photo_url, description, market, is_sponsored, sponsored_until)
SELECT u.id, 'Pommes de terre', 'Fruits & légumes', 'kg', 1200,
  '[{"minQuantity":10,"price":1000}]'::jsonb, 60, 'A', NULL,
  'Pommes de terre de l''Ouest, fermes et de belle taille.', 'Marché Congo',
  true, now() + interval '90 days'
FROM users u WHERE u.email = 'etoundi@sellam.cm'
AND NOT EXISTS (SELECT 1 FROM products p WHERE p.seller_id = u.id AND p.name = 'Pommes de terre');

INSERT INTO products (seller_id, name, category, unit, price, bulk_price_tiers, quantity_available, quality_grade, photo_url, description, market, is_sponsored, sponsored_until)
SELECT u.id, 'Arachides décortiquées', 'Provisions', 'kg', 1500,
  '[]'::jsonb, 40, 'A', NULL,
  'Arachides décortiquées, pour la pâte d''arachide et les collations.', 'Marché Congo',
  true, now() + interval '90 days'
FROM users u WHERE u.email = 'etoundi@sellam.cm'
AND NOT EXISTS (SELECT 1 FROM products p WHERE p.seller_id = u.id AND p.name = 'Arachides décortiquées');

INSERT INTO products (seller_id, name, category, unit, price, bulk_price_tiers, quantity_available, quality_grade, photo_url, description, market, is_sponsored, sponsored_until)
SELECT u.id, 'Maïs jaune', 'Provisions', 'kg', 900,
  '[{"minQuantity":10,"price":800}]'::jsonb, 80, 'B', NULL,
  'Maïs jaune sec, pour le pap, le corn chaff ou l''élevage.', 'Marché Central',
  true, now() + interval '90 days'
FROM users u WHERE u.email = 'vivres.deido@sellam.cm'
AND NOT EXISTS (SELECT 1 FROM products p WHERE p.seller_id = u.id AND p.name = 'Maïs jaune');

INSERT INTO products (seller_id, name, category, unit, price, bulk_price_tiers, quantity_available, quality_grade, photo_url, description, market, is_sponsored, sponsored_until)
SELECT u.id, 'Crevettes fraîches', 'Provisions', 'kg', 3500,
  '[{"minQuantity":5,"price":3200}]'::jsonb, 20, 'A', NULL,
  'Crevettes fraîches débarquées du jour au port de pêche.', 'Marché du Poisson (Deido)',
  true, now() + interval '90 days'
FROM users u WHERE u.email = 'vivres.deido@sellam.cm'
AND NOT EXISTS (SELECT 1 FROM products p WHERE p.seller_id = u.id AND p.name = 'Crevettes fraîches');

INSERT INTO products (seller_id, name, category, unit, price, bulk_price_tiers, quantity_available, quality_grade, photo_url, description, market, is_sponsored, sponsored_until)
SELECT u.id, 'Crabes frais', 'Provisions', 'kg', 4000,
  '[]'::jsonb, 18, 'A', NULL,
  'Crabes frais de mangrove, idéals pour le pepe soup et les sauces.', 'Marché du Poisson (Deido)',
  true, now() + interval '90 days'
FROM users u WHERE u.email = 'vivres.deido@sellam.cm'
AND NOT EXISTS (SELECT 1 FROM products p WHERE p.seller_id = u.id AND p.name = 'Crabes frais');

INSERT INTO products (seller_id, name, category, unit, price, bulk_price_tiers, quantity_available, quality_grade, photo_url, description, market, is_sponsored, sponsored_until)
SELECT u.id, 'Artisanat (masques & tam-tams)', 'Textiles', 'pièce', 15000,
  '[]'::jsonb, 10, 'A', NULL,
  'Masques sculptés, tam-tams (djembés) et objets d''artisanat camerounais faits main.', 'Marché des Fleurs (Akwa)',
  true, now() + interval '90 days'
FROM users u WHERE u.email = 'beatrice@sellam.cm'
AND NOT EXISTS (SELECT 1 FROM products p WHERE p.seller_id = u.id AND p.name = 'Artisanat (masques & tam-tams)');
