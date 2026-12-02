import { readFile } from "node:fs/promises";
import pg from "pg";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required.");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  for (const file of ["accounts.sql", "scheduling.sql", "meta.sql"]) {
    const sql = await readFile(new URL(`../db/${file}`, import.meta.url), "utf8");
    await pool.query(sql);
  }
  console.log("Account, Meta and scheduling schemas are ready.");
} finally {
  await pool.end();
}
