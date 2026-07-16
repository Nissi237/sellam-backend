# Deploying Sellam for free

Architecture: **Frontend → Vercel**, **Backend → Render**, **Database → Neon**.
All three have a free tier and the app keeps every feature (including real-time).

> Keep `PAYMENTS_MODE=demo` throughout so **no real Mobile Money charges** happen.

---

## 1. Database — Neon (free Postgres)

1. Create an account at https://neon.tech and a new project (region close to you).
2. Copy the **connection string** (looks like
   `postgresql://user:pass@ep-xxxx.aws.neon.tech/dbname?sslmode=require`).
3. Load the schema + demo data **from your machine**, pointing at Neon:
   ```bash
   cd sellam-backend
   # Windows PowerShell:
   $env:DATABASE_URL="postgresql://...neon.../dbname?sslmode=require"; npm run db:setup
   # macOS/Linux:
   DATABASE_URL="postgresql://...neon.../dbname?sslmode=require" npm run db:setup
   ```
   `db:setup` creates all tables and seeds the demo accounts (admin + 3 clients).
   Use `npm run db:migrate` for schema only (no demo data).

## 2. Backend — Render (free web service, supports WebSockets)

1. Push `sellam-backend` to its **own GitHub repo** (it isn't pushed yet):
   ```bash
   cd sellam-backend
   git add .
   git commit -m "Backend ready for deployment"
   git remote add origin https://github.com/<you>/sellam-backend.git
   git branch -M main
   git push -u origin main
   ```
2. On https://render.com → **New + → Web Service** → connect that repo.
   (Or **New + → Blueprint** — it will read the included `render.yaml`.)
3. Settings (if not using the blueprint):
   - **Build command:** `npm install --include=dev && npm run build`
   - **Start command:** `npm start`
   - **Health check path:** `/health`
   - **Instance type:** Free
4. **Environment variables** (Render dashboard → Environment):
   | Key | Value |
   |---|---|
   | `DATABASE_URL` | your Neon connection string |
   | `JWT_SECRET` | a long random string |
   | `PAYMENTS_MODE` | `demo` |
   | `DATABASE_SSL` | `true` |
   | `PLATFORM_COMMISSION_RATE` | `0.05` |
   (Leave the `MONETBIL_*` vars empty in demo mode.)
5. Deploy. When it's live, copy the URL, e.g. `https://sellam-backend.onrender.com`.
   Open `https://sellam-backend.onrender.com/health` — it should return
   `{"status":"ok","database":"connected"}`.

## 3. Frontend — Vercel (free)

The repo `sellam-frontend` already exists. `vercel.json` (added) makes client-side
routes work on refresh.

1. Push your latest frontend changes:
   ```bash
   cd sellam-frontend
   git add .
   git commit -m "About/Contact/FAQ pages, product images, deploy config"
   git push
   ```
2. On https://vercel.com → **Add New → Project** → import `sellam-frontend`.
   Vercel auto-detects Vite (build `npm run build`, output `dist`).
3. **Environment Variables** → add:
   | Key | Value |
   |---|---|
   | `VITE_API_URL` | your Render URL, e.g. `https://sellam-backend.onrender.com` |
   Also change the committed `sellam-frontend/.env` from `http://localhost:5000`
   to the Render URL (or delete that line) so local builds don't override it.
4. Deploy. Your app is live at `https://sellam-frontend.vercel.app`.

---

## Good to know (free-tier limits)

- **Render free spins down after ~15 min idle** — the first request then takes
  ~30–50 s to wake. Fine for a demo/portfolio.
- **Uploaded images are ephemeral on Render free** — the disk resets on each
  deploy/restart, so seller-uploaded photos won't persist. For permanent uploads,
  move `middleware/upload.ts` to a free object store (Cloudinary) later. Products
  with URL-based or keyword-fallback images are unaffected.
- **Keep `PAYMENTS_MODE=demo`.** Switch to `live` (and fill `MONETBIL_*`) only when
  you deliberately want real payments.
- **Admin login:** `admin@sellam.cm` / `admin123` — change it before going public.
