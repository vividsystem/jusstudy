import { migrate } from "drizzle-orm/node-postgres/migrator"
import * as schema from "@server/services/db/schema"
import { drizzle } from "drizzle-orm/node-postgres";

const dbUrl = (process.env.DATABASE_MIGRATOR_URL || process.env.DATABASE_URL)!

const db = drizzle(dbUrl, { schema });

console.log("Start migration")
await migrate(db, {
	migrationsFolder: "./drizzle/",
});

console.log("Migration complete")
process.exit()
