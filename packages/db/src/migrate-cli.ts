import { createDb } from "./client.js";
import { runMigrations } from "./migrate.js";

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required");
  const { db, pool } = createDb(connectionString);
  try {
    await runMigrations(db);
    console.log("migrations applied");
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
