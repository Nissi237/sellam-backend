# Deploying Sellam — Neon + Vercel (free, no credit card)

| Piece | Host | Why |
|---|---|---|
| PostgreSQL | **Neon** | Free serverless Postgres |
| API (Express + Socket.io) | **Render** | Free web service; supports WebSockets |
| PWA (React/Vite) | **Vercel** | Free static hosting + global CDN |

Deploy in this order: **database → backend → frontend** (each step needs the URL
from the previous one).

> ⚠️ Keep `PAYMENTS_MODE=demo` the whole way through so **no real Mobile Money
> charges** are ever made.

---

## Step 1 — Database on Neon

1. Sign up at **https://neon.tech** → **New Project** (pick a region near Douala,
   e.g. `eu-central-1`). Name it `sellam`.
2. On the project dashboard, copy the **Connection string**. It looks like:
   ```
   postgresql://USER:PASSWORD@ep-xxxx-yyyy.eu-central-1.aws.neon.tech/neondb?sslmode=require
   ```
   Keep `?sslmode=require` — the app enables TLS automatically for non-local hosts.
3. **Create the tables and demo data** from your own machine (one time):
   ```powershell
   # Windows PowerShell, from sellam-backend/
   $env:DATABASE_URL="postgresql://USER:PASSWORD@ep-xxxx.aws.neon.tech/neondb?sslmode=require"
   npm run db:setup
   ```
   ```bash
   # macOS / Linux / Git Bash
   cd sellam-backend
   DATABASE_URL="postgresql://USER:PASSWORD@ep-xxxx.aws.neon.tech/neondb?sslmode=require" npm run db:setup
   ```
   - `npm run db:setup` → all tables **+ demo accounts** (admin + 3 clients).
   - `npm run db:migrate` → tables only, no demo data.
   - Both are **idempotent** — safe to re-run.
4. Confirm it worked: in Neon's **SQL Editor** run
   ```sql
   SELECT role, COUNT(*) FROM users GROUP BY role;
   ```
   You should see `admin`, `seller`, `individual_buyer`, `corporate_buyer`.

---

## Step 2 — Backend on Render

The backend has a local git repo but **no GitHub remote yet**.

1. Create an **empty** repo on GitHub named `sellam-backend` (no README).
2. Push it:
   ```bash
   cd sellam-backend
   git add .
   git commit -m "Sellam API ready for deployment"
   git branch -M main
   git remote add origin https://github.com/<your-username>/sellam-backend.git
   git push -u origin main
   ```
   (`.env` is gitignored — your DB password and Monetbil keys stay off GitHub.)
3. Sign up at **https://render.com** → **New + → Web Service** → connect the repo.
4. Configure:
   | Setting | Value |
   |---|---|
   | Runtime | Node |
   | Build command | `npm install --include=dev && npm run build` |
   | Start command | `npm start` |
   | Health check path | `/health` |
   | Instance type | Free |

   `--include=dev` matters: TypeScript is a devDependency and the build needs it.
   *(Alternative: **New + → Blueprint** — Render reads the included `render.yaml`
   and fills all of this in for you.)*
5. Add **Environment Variables**:
   | Key | Value |
   |---|---|
   | `DATABASE_URL` | your Neon connection string from Step 1 |
   | `JWT_SECRET` | a long random string (generate your own) |
   | `PAYMENTS_MODE` | `demo` |
   | `DATABASE_SSL` | `true` |
   | `PLATFORM_COMMISSION_RATE` | `0.05` |

   Leave the `MONETBIL_*` variables empty while in demo mode.
   Don't set `PORT` — Render provides it.
6. **Create Web Service**. When the deploy finishes, copy the URL, e.g.
   `https://sellam-backend.onrender.com`.
7. **Verify** — open in a browser:
   ```
   https://sellam-backend.onrender.com/health
   ```
   Expected: `{"status":"ok","database":"connected"}`
   If it says `disconnected`, your `DATABASE_URL` is wrong.

---

## Step 3 — Frontend on Vercel

The repo **`sellam-frontend` is already on GitHub and up to date**, and
`vercel.json` (SPA rewrite) is already committed.

1. First, stop the committed `.env` from forcing localhost in the production
   build. Edit `sellam-frontend/.env`:
   ```diff
   - VITE_API_URL=http://localhost:5000
   + VITE_API_URL=https://sellam-backend.onrender.com
   ```
   Then commit and push:
   ```bash
   cd sellam-frontend
   git add .env && git commit -m "Point API at Render" && git push
   ```
   *(It's not a secret — just a base URL. For local dev afterwards, use
   `.env.local`, which git ignores.)*
2. Sign up at **https://vercel.com** → **Add New → Project** → import
   `sellam-frontend`. Vercel auto-detects Vite:
   | Setting | Value (auto) |
   |---|---|
   | Framework | Vite |
   | Build command | `npm run build` |
   | Output directory | `dist` |
3. Add an **Environment Variable** (belt and braces):
   | Key | Value | Environments |
   |---|---|---|
   | `VITE_API_URL` | `https://sellam-backend.onrender.com` | Production, Preview |
4. **Deploy.** Your app goes live at `https://sellam-frontend.vercel.app`.

---

## Step 4 — Verify end to end

1. Open your Vercel URL. The home page and **Browse** should show products
   (that data is coming from Render → Neon).
2. Log in at `/login` with a demo account: `buyer@sellam.cm` / `demo1234`.
3. Log in at `/admin/login` with `admin@sellam.cm` / `admin123` — the dashboard
   charts, Kanban and accounts table should populate.

If Browse is empty and the console shows network errors, `VITE_API_URL` is wrong
or the Render service is still waking up (see below).

---

## Free-tier realities

- **Render sleeps after ~15 min idle.** The next request takes ~30–50 s to wake
  it. The first page load after a quiet period will feel slow — normal, and fine
  for a demo or portfolio.
- **Uploaded images don't persist on Render free.** The disk resets on every
  deploy/restart, so seller-uploaded photos disappear. Products using URL images
  or the keyword fallback are unaffected. For permanent uploads, switch
  `src/middleware/upload.ts` to Cloudinary (free tier) later.
- **Neon free** suspends the database when idle; the first query wakes it in a
  second or two.
- **Vercel free** is generous for a static PWA — no practical limits here.

## Security before you share the link

- [ ] Change the admin password (currently `admin123`).
- [ ] Set a strong, unique `JWT_SECRET` on Render.
- [ ] Keep `PAYMENTS_MODE=demo` until you deliberately want real payments.
- [ ] Remove or change the demo accounts if the app goes public.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Render build fails: `tsc: not found` | Build command must include `--include=dev` |
| `/health` → `database: disconnected` | Wrong `DATABASE_URL`, or missing `?sslmode=require` |
| Frontend loads but no data | `VITE_API_URL` wrong, or `.env` still points to localhost — redeploy after fixing |
| 404 on refresh at `/about`, `/admin` | `vercel.json` missing (it's committed — confirm it deployed) |
| First request very slow | Render free cold start; just wait ~40 s |
