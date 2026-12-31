import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { hashPassword } from "better-auth/crypto";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { ENV, STAGING } from "@server/lib/config";
import db, { type QueryObject } from "@server/services/db";
import * as schema from "@server/services/db/schema";

const { accounts, staffAudit, staffGrants, users, userStats } = schema;

const staffId = "orchard-staging-staff";
const staffEmail = "staff@jusstudy.invalid";
const fixtureId = /^orchard-staging-user-([0-9a-f-]{36})$/;

export const stagingStaffEnabled = STAGING && Boolean(process.env.STAGING_STAFF_PASSWORD_HASH);

export function isStagingStaffFixture(user: { id: string; slackId: string; email: string; emailVerified: boolean }) {
	if (!stagingStaffEnabled || !user.emailVerified || user.slackId !== user.id) return false;
	if (user.id === staffId) return user.email === staffEmail;
	const match = fixtureId.exec(user.id);
	return Boolean(match && user.email === `test-${match[1]}@jusstudy.invalid`);
}

async function saveFixture(db: QueryObject, fixture: { id: string; email: string; name: string; passwordHash: string }) {
	const { id, email, name, passwordHash } = fixture;
	const [created] = await db.insert(users).values({
		id, name, email, nickname: name, slackId: id,
		emailVerified: true, yswsEligible: true, verificationStatus: "verified",
	}).onConflictDoNothing({ target: users.id }).returning({ id: users.id });
	await db.insert(userStats).values({ userId: id }).onConflictDoNothing();
	await db.insert(accounts).values({
		id, accountId: id, providerId: "credential", userId: id, password: passwordHash,
	}).onConflictDoUpdate({
		target: accounts.id,
		set: { password: passwordHash, updatedAt: new Date() },
		setWhere: sql`${accounts.password} is distinct from ${passwordHash}`,
	});
	return Boolean(created);
}

export async function createStagingUser(name: string, actorId: string) {
	if (!stagingStaffEnabled) throw new Error("Staging user creation is disabled");
	const uuid = randomUUID();
	const id = `orchard-staging-user-${uuid}`;
	const email = `test-${uuid}@jusstudy.invalid`;
	const password = randomBytes(24).toString("base64url");
	const passwordHash = await hashPassword(password);
	await db.transaction(async tx => {
		await saveFixture(tx, { id, email, name, passwordHash });
		await tx.insert(staffAudit).values({ actorId, targetId: id, action: "staging_user_created" });
	});
	return { id, email, password };
}

export async function prepareStagingDatabase() {
	const passwordHash = process.env.STAGING_TEST_PASSWORD_HASH;
	const staffHash = process.env.STAGING_STAFF_PASSWORD_HASH;
	const hashPattern = /^[a-f0-9]+:[a-f0-9]+$/i;
	if (!STAGING || !passwordHash || !hashPattern.test(passwordHash) || (staffHash && !hashPattern.test(staffHash))) {
		throw new Error("Staging requires valid test password hashes");
	}

	const connection = new Client({ connectionString: ENV.DATABASE_URL });
	await connection.connect();
	try {
		// Serialize startup across overlapping Orchard rollouts.
		await connection.query("SELECT pg_advisory_lock(197531, 1)");
		const stagingDb = drizzle(connection, { schema });
		await migrate(stagingDb, { migrationsFolder: fileURLToPath(new URL("../../drizzle/", import.meta.url)) });
		await stagingDb.transaction(async tx => {
			await saveFixture(tx, {
				id: "orchard-staging-tester", email: "tester@jusstudy.invalid", name: "Staging Tester", passwordHash,
			});
			if (staffHash && await saveFixture(tx, {
				id: staffId, email: staffEmail, name: "Staging Supa Admin", passwordHash: staffHash,
			})) {
				await tx.insert(staffGrants).values({ userId: staffId, permission: "supa_admin" });
				await tx.insert(staffAudit).values({
					actorId: "staging-bootstrap", targetId: staffId, action: "permission_granted", details: { permission: "supa_admin" },
				});
			}
		});
	} finally {
		await connection.end();
	}
}
