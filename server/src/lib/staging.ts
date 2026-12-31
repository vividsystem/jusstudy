import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { eq } from "drizzle-orm";
import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { ENV } from "@server/lib/config";
import { accounts, users, userStats } from "@server/services/db/schema";

const testUserId = "orchard-staging-tester";
const testEmail = "tester@jusstudy.invalid";

export async function prepareStagingDatabase() {
	const passwordHash = process.env.STAGING_TEST_PASSWORD_HASH;
	if (!passwordHash || !/^[a-f0-9]+:[a-f0-9]+$/i.test(passwordHash)) {
		throw new Error("Staging requires a Better Auth test password hash");
	}


	const connection = new Client({ connectionString: ENV.DATABASE_URL });
	await connection.connect();
	try {
		// Serialize startup across overlapping Orchard rollouts.
		await connection.query("SELECT pg_advisory_lock(197531, 1)");
		const db = drizzle(connection);
		await migrate(db, { migrationsFolder: fileURLToPath(new URL("../../drizzle/", import.meta.url)) });
		await db.transaction(async (tx) => {
			await tx.insert(users).values({
				id: testUserId,
				name: "Staging Tester",
				email: testEmail,
				emailVerified: true,
				nickname: "Staging Tester",
				slackId: testUserId,
				yswsEligible: true,
				verificationStatus: "verified",
			}).onConflictDoNothing({ target: users.id });

			await tx.insert(userStats).values({ userId: testUserId }).onConflictDoNothing();

			const [existing] = await tx.select({ password: accounts.password })
				.from(accounts).where(eq(accounts.id, testUserId));
			if (existing?.password === passwordHash) return;

			await tx.insert(accounts).values({
				id: testUserId,
				accountId: testUserId,
				providerId: "credential",
				userId: testUserId,
				password: passwordHash,
			}).onConflictDoUpdate({
				target: accounts.id,
				set: { password: passwordHash, updatedAt: new Date() },
			});
		});
	} finally {
		await connection.end();
	}
}
