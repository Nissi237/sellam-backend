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

-- -----------------------------------------------------------------------------
-- Demo sales / transaction history so the dashboards (seller analytics + graphs,
-- buyer & corporate order history, admin activity review) show real data.
-- 12 orders over ~5 weeks: the individual buyer + corporate buyer purchasing
-- from the demo seller. Most delivered (revenue + released escrow); the newest
-- few still in flight. Idempotent: skipped once the demo seller has any order.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_seller uuid; v_buyer uuid; v_corp uuid; v_plantain uuid; v_riz uuid;
  v_order uuid; v_buyer_pick uuid; i int; v_days int;
  v_qty numeric; v_price numeric; v_total numeric; v_name text; v_unit text;
  v_status text; v_pay text; v_provider text; v_momo text; v_created timestamp;
BEGIN
  SELECT id INTO v_seller FROM users WHERE email = 'seller@sellam.cm';
  SELECT id INTO v_buyer  FROM users WHERE email = 'buyer@sellam.cm';
  SELECT id INTO v_corp   FROM users WHERE email = 'corporate@sellam.cm';
  SELECT id INTO v_plantain FROM products WHERE seller_id = v_seller AND name = 'Plantains mûrs';
  SELECT id INTO v_riz      FROM products WHERE seller_id = v_seller AND name = 'Sac de riz 25 kg';

  IF v_seller IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM orders WHERE seller_id = v_seller) THEN RETURN; END IF;

  FOR i IN 1..12 LOOP
    v_days := i * 3;                                   -- one order every ~3 days
    v_created := now() - (v_days || ' days')::interval;

    IF i % 3 = 0 THEN v_buyer_pick := v_corp; ELSE v_buyer_pick := v_buyer; END IF;

    IF i % 2 = 0 THEN
      v_name := 'Plantains mûrs'; v_unit := 'régime'; v_price := 2500; v_qty := 2 + (i % 4);
    ELSE
      v_name := 'Sac de riz 25 kg'; v_unit := 'sac'; v_price := 18000; v_qty := 1 + (i % 3);
    END IF;
    v_total := v_price * v_qty;

    IF i <= 2 THEN v_status := 'out_for_delivery'; v_pay := 'held_escrow';
    ELSIF i = 3 THEN v_status := 'confirmed';       v_pay := 'held_escrow';
    ELSE           v_status := 'delivered';         v_pay := 'released';
    END IF;

    IF v_buyer_pick = v_corp THEN v_provider := 'Orange Money'; v_momo := '690000003';
    ELSE                          v_provider := 'MTN MoMo';     v_momo := '650000001';
    END IF;

    INSERT INTO orders (buyer_id, seller_id, type, status, total_amount, delivery_mode,
                        delivery_address, estimated_window, created_at)
    VALUES (v_buyer_pick, v_seller,
            CASE WHEN v_buyer_pick = v_corp THEN 'bulk' ELSE 'retail' END,
            v_status, v_total, 'delivery', 'Akwa, Douala', 'Aujourd''hui 14:00–16:00', v_created)
    RETURNING id INTO v_order;

    INSERT INTO order_items (order_id, product_id, product_name, unit, quantity, unit_price)
    VALUES (v_order, CASE WHEN i % 2 = 0 THEN v_plantain ELSE v_riz END,
            v_name, v_unit, v_qty, v_price);

    INSERT INTO payments (order_id, provider, payer_momo_number, amount, status,
                          transaction_ref, created_at, updated_at)
    VALUES (v_order, v_provider, v_momo, v_total, v_pay,
            'DEMO-' || upper(substr(md5(random()::text), 1, 10)), v_created, v_created);
  END LOOP;
END $$;
