// One-shot database setup for a fresh (e.g. Neon/Supabase) database.
//   npm run db:migrate      -> schema only (safe, idempotent)
//   npm run db:setup        -> schema + demo seed data
// Run it locally with DATABASE_URL pointing at the target database.
import fs from "fs";
import path from "path";
import { pool } from "../config/db";

// Ordered by dependency. Every file uses CREATE TABLE IF NOT EXISTS / guarded
// inserts, so re-running is safe.
// NOTE: schema_fraud.sql must run BEFORE schema_uploads.sql — fraud ADDs the
// products.image_flag_status column, and uploads then widens it to VARCHAR(20)
// and re-adds its CHECK. Reversed, a fresh database fails with
// 'column "image_flag_status" of relation "products" does not exist'.
const SCHEMA = [
  "schema.sql",
  "schema_commerce.sql",
  "schema_b2b.sql",
  "schema_delivery.sql",
  "schema_finance.sql",
  "schema_marketing.sql",
  "schema_payouts.sql",
  "schema_fraud.sql",
  "schema_uploads.sql",
];
const SEEDS = ["seed.sql", "seed_demo_accounts.sql"];

async function run(files: string[], fatal: boolean) {
  for (const f of files) {
    const p = path.join(__dirname, f);
    if (!fs.existsSync(p)) {
      console.log(`  skip (missing): ${f}`);
      continue;
    }
    const sql = fs.readFileSync(p, "utf8");
    try {
      await pool.query(sql);
      console.log(`  ok  ${f}`);
    } catch (err) {
      console.error(`  FAIL ${f}: ${(err as Error).message}`);
      if (fatal) throw err;
    }
  }
}

(async () => {
  const withSeed = process.argv.includes("--seed");
  console.log("Applying schema…");
  try {
    await run(SCHEMA, true);
    if (withSeed) {
      console.log("Applying seed data…");
      await run(SEEDS, false); // seed errors are non-fatal
    }
    console.log("Database setup complete.");
  } catch {
    console.error("Database setup failed.");
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
