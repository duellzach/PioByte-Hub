import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "../shared/schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  // Managed Postgres closes idle connections; recycle ours before it does.
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  // A runaway query shouldn't hold a connection (and a request) forever.
  statement_timeout: 30_000,
});

// When the server drops an idle connection, pg emits 'error' on the pool. With
// no listener Node treats that as an uncaught exception and the whole site goes
// down. The pool discards the broken client on its own — just log it.
pool.on("error", (err) => {
  console.error("Postgres pool error (idle client dropped; continuing):", err.message);
});
export const db = drizzle(pool, { schema });
