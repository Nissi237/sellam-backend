import { Pool } from "pg";
import dotenv from "dotenv";

dotenv.config();

// Managed Postgres (Neon, Supabase, Render, …) requires TLS; local dev does not.
// Enable SSL automatically for any non-local DATABASE_URL, or force it with
// DATABASE_SSL=true.
const url = process.env.DATABASE_URL || "";
const isLocal = /@(localhost|127\.0\.0\.1)/.test(url);
const useSSL = process.env.DATABASE_SSL === "true" || (!!url && !isLocal);

export const pool = new Pool({
  connectionString: url,
  ssl: useSSL ? { rejectUnauthorized: false } : false,
});

pool.on("error", (err) => {
  console.error("Unexpected PostgreSQL error:", err);
});