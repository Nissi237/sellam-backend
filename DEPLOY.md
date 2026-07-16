# Deploying Sellam — Neon + Vercel (free, no credit card)

| Piece | Host | Status |
|---|---|---|
| PostgreSQL | **Neon** | ✅ already migrated |
| API (Express) | **Vercel** | serverless function |
| PWA (React/Vite) | **Vercel** | static + CDN |

Two separate Vercel projects, one repo each. No credit card required anywhere.

> ⚠️ Keep `PAYMENTS_MODE=demo` so **no real Mobile Money charges** happen.

## Why not Render?
Render's signup page was unreachable. Koyeb and Fly.io have both dropped their
free tiers, and Firebase/Cloud Run require a card. Vercel is the remaining
card-free option — at the cost of real-time (see below).

## The real-time trade-off (important)
Serverless functions **cannot hold WebSocket connections open**, so Socket.io is
not initialised on Vercel. Instead the UI **polls** the REST endpoints:

| Feature | Self-hosted | On Vercel |
|---|---|---|
| Notifications | instant push | refresh every **15 s** |
| Chat (B2B) | instant push | refresh every **5 s** |
| Delivery tracking | instant push | refresh every **5 s** |

Everything still works — updates arrive a few seconds later instead of instantly.
Polling pauses while the tab is hidden. The Socket.io code is **retained**
(`src/server.ts` + `src/lib/socket.ts` on the frontend), so real-time switches
back on automatically if the API ever moves to a WebSocket-capable host.

---

## Step 1 — Database (done ✅)

Neon is migrated and verified: 28 tables, demo accounts seeded.
To re-run against a fresh database:
```powershell
$env:DATABASE_URL="postgresql://USER:PASSWORD@ep-xxxx.aws.neon.tech/neondb?sslmode=require"
npm run db:setup     # schema + demo data   (db:migrate = schema only)
```

**Use Neon's POOLED connection string for Vercel.** Serverless opens many short
connections and will exhaust a direct endpoint. In the Neon dashboard pick the
**Pooled connection** (host contains `-pooler`).

## Step 2 — API on Vercel

Repo: `Nissi237/sellam-backend` (pushed). `vercel.json` + `api/index.ts` are in it.

1. [vercel.com](https://vercel.com) → **Add New → Project** → import **`sellam-backend`**.
2. Framework preset: **Other**. Leave build settings alone — `vercel.json` sets
   `outputDirectory: public`, and `api/index.ts` is auto-built as a function.
3. **Environment Variables:**
   | Key | Value |
   |---|---|
   | `DATABASE_URL` | Neon **pooled** string (`...-pooler...?sslmode=require`) |
   | `JWT_SECRET` | a long random string |
   | `PAYMENTS_MODE` | `demo` |
   | `DATABASE_SSL` | `true` |
   | `PLATFORM_COMMISSION_RATE` | `0.05` |

   Don't set `PORT` — serverless doesn't use it.
4. **Deploy**, then check:
   ```
   https://sellam-backend.vercel.app/health
   ```
   Expect: `{"status":"ok","database":"connected","realtime":"polling"}`
   `"realtime":"polling"` confirms it detected the serverless environment.

## Step 3 — Frontend on Vercel

Repo: `Nissi237/sellam-frontend` (pushed, `vercel.json` included).

1. Edit `sellam-frontend/.env` — replace `http://localhost:5000` with your API URL:
   ```
   VITE_API_URL=https://sellam-backend.vercel.app
   ```
   Commit and push. *(Not a secret — just a base URL. Use `.env.local` for local
   dev; it's gitignored.)*
2. **Add New → Project** → import `sellam-frontend`. Vercel auto-detects Vite
   (build `npm run build`, output `dist`).
3. Add env var `VITE_API_URL` = same API URL (Production + Preview).
4. **Deploy** → live at `https://sellam-frontend.vercel.app`.

## Step 4 — Verify

1. Open the frontend URL — Browse should list products (data from Vercel → Neon).
2. `/login` with `buyer@sellam.cm` / `demo1234`.
3. `/admin/login` with `admin@sellam.cm` / `admin123` — charts, Kanban and the
   accounts table should populate.

---

## Known limits

- **Uploads don't persist.** Vercel's filesystem is read-only except `/tmp`,
  which is per-instance and wiped on cold start. `middleware/upload.ts` targets
  `/tmp` there so nothing crashes, but seller-uploaded photos vanish. Products
  using URL images or the keyword fallback are unaffected. Fix: object storage
  (Vercel Blob / Cloudinary).
- **Cold starts.** First request after idle takes a second or two. Neon also
  sleeps when idle and wakes on the first query.
- **Function timeout.** Vercel's free tier caps execution (~10 s); all endpoints
  here are well under it.

## Security before sharing the link

- [ ] Change the admin password (`admin123`).
- [ ] Strong, unique `JWT_SECRET`.
- [ ] Rotate the Neon password if it has ever been screenshotted.
- [ ] Keep `PAYMENTS_MODE=demo`.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `No Output Directory named "public"` | `vercel.json` sets it — confirm the file deployed |
| `"database":"disconnected"` | Wrong `DATABASE_URL`, or missing `?sslmode=require` |
| `too many connections` | Use Neon's **pooled** (`-pooler`) string |
| 404 on every API route | `vercel.json` rewrite missing — every path must go to `/api` |
| Frontend loads, no data | `VITE_API_URL` wrong or `.env` still localhost — fix and redeploy |
| Chat/tracking feel slow | Expected: polling, not push (see the trade-off table) |
