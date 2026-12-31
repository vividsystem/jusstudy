import { createHash, randomBytes } from "node:crypto"
import { eq, inArray } from "drizzle-orm"
import type { Transaction } from "@server/services/db"
import { fulfilmentInvites, fulfilmentPasskeys, fulfilmentSessions, sessions, staffAudit, staffGrants, users } from "@server/services/db/schema"
import { hasPermission } from "@shared/staff"
import { HTTPException } from "hono/http-exception"

const enrolmentLifetime = 20 * 60_000

export const enrolmentDigest = (code: string) => createHash("sha256").update(code).digest("hex")

export async function issueFulfilmentCode(tx: Transaction, id: string, actorId: string, reset: boolean) {
	const [person] = await tx.select({ banned: users.banned }).from(users).where(eq(users.id, id)).for("update")
	const grants = await tx.select().from(staffGrants).where(eq(staffGrants.userId, id))
	if (!person || person.banned || !hasPermission(grants.map(row => row.permission), "fulfiller")) {
		throw new HTTPException(403, { message: "This participant needs fulfilment access first." })
	}
	const [key] = await tx.select().from(fulfilmentPasskeys).where(eq(fulfilmentPasskeys.userId, id)).for("update")
	if (key && !reset) throw new HTTPException(409, { message: "A passkey is already enrolled. Confirm replacement first." })
	if (reset) {
		await tx.delete(fulfilmentPasskeys).where(eq(fulfilmentPasskeys.userId, id))
		await tx.delete(fulfilmentSessions).where(inOwnSessions(tx, id))
	}
	const code = randomBytes(24).toString("base64url")
	const expiresAt = new Date(Date.now() + enrolmentLifetime)
	const values = { userId: id, codeDigest: enrolmentDigest(code), expiresAt }
	await tx.insert(fulfilmentInvites).values(values)
		.onConflictDoUpdate({ target: fulfilmentInvites.userId, set: values })
	await tx.insert(staffAudit).values({ actorId, targetId: id, action: reset ? "passkey_reset" : "passkey_code_issued" })
	return { code, expiresAt }
}

function inOwnSessions(tx: Transaction, id: string) {
	return inArray(fulfilmentSessions.sessionId, tx.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, id)))
}
