# Sellam — Login Credentials (demo / illustration)

> ⚠️ **Demo credentials only.** These are seeded for local development and
> illustration. Change or remove them before any public/production deployment.

The **admin** and **client** logins are intentionally separate doors (different
backend folders and different frontend routes), so admins sign in independently
of regular users.

---

## Admin console

Seeded by [`src/db/schema_fraud.sql`](src/db/schema_fraud.sql).

| Field    | Value            |
| -------- | ---------------- |
| Email    | `admin@sellam.cm` |
| Password | `admin123`       |
| Role     | `admin`          |

- **Frontend login page:** `/admin/login`  → console at `/admin`
- **Backend endpoint:** `POST /admin/auth/login` (see `src/auth/admin/`)
- A client account cannot log in here, and an admin cannot log in through the
  client door — the two are cross-rejected.

---

## Client demo accounts

Seeded by [`src/db/seed_demo_accounts.sql`](src/db/seed_demo_accounts.sql).
**Password for all three:** `demo1234`

| Role              | Email                 | Phone          | Name                     | Notes                                            |
| ----------------- | --------------------- | -------------- | ------------------------ | ------------------------------------------------ |
| Individual buyer  | `buyer@sellam.cm`     | `237650000001` | Awa Demo (Acheteuse)     | MTN MoMo wallet `650000001`                      |
| Seller            | `seller@sellam.cm`    | `237650000002` | Boris Demo (Vendeur)     | MTN MoMo wallet `650000002`; 2 sample listings   |
| Corporate buyer   | `corporate@sellam.cm` | `237650000003` | Étoile SARL (Achat pro)  | Orange Money wallet `690000003`; business profile |

- **Frontend login page:** `/login`
- **Backend endpoint:** `POST /auth/login`
- Sign in with **either** the email + password **or** phone + OTP (the demo OTP
  flow uses `POST /auth/otp/request`).

---

## Re-seeding

Both seed scripts are **idempotent** (every `INSERT` is guarded by `NOT EXISTS`),
so re-running them is safe and won't create duplicates.

```bash
# from sellam-backend/, against the configured database (see .env DATABASE_URL)
psql "$DATABASE_URL" -f src/db/schema_fraud.sql          # admin account
psql "$DATABASE_URL" -f src/db/seed_demo_accounts.sql    # 3 demo clients
```

> Passwords are stored hashed with pgcrypto (`crypt(..., gen_salt('bf'))`), so the
> plaintext values above exist **only** in these seed scripts and this document —
> never in the database.
