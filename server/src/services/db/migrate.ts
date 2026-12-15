import { migrate } from "drizzle-orm/node-postgres/migrator"
import * as schema from "@server/services/db/schema"
import { drizzle } from "drizzle-orm/node-postgres";

const db = drizzle(process.env.DATABASE_URL!, { schema });

await migrate(db, {
	migrationsFolder: "./drizzle/",
});

console.log("Migration complete")
process.exit()
