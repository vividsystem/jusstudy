import { eq } from "drizzle-orm"
import { HTTPException } from "hono/http-exception"
import type { Transaction } from "@server/services/db"
import { bookLedger, users } from "@server/services/db/schema"

export const budgetForBooks = (books: number) => Math.round(Math.fround(books) * 500)

export async function changeBooks(tx: Transaction, input: {
	id?: string; userId: string; actorId: string; delta: number; reason: string
	kind: typeof bookLedger.$inferInsert.kind; orderId?: string; expectedBalance?: number
}) {
	const [user] = await tx.select({ coins: users.coins, banned: users.banned }).from(users)
		.where(eq(users.id, input.userId)).for("update")
	if (!user) throw new HTTPException(404, { message: "Participant not found." })
	if (input.id) {
		const [prior] = await tx.select().from(bookLedger).where(eq(bookLedger.id, input.id))
		if (prior) {
			if (prior.userId !== input.userId || prior.actorId !== input.actorId || prior.reason !== input.reason
				|| prior.delta !== input.delta || prior.before !== input.expectedBalance || prior.kind !== input.kind) {
				throw new HTTPException(409, { message: "This adjustment ID has already been used." })
			}
			return prior
		}
	}
	if (input.kind === "purchase" && user.banned) throw new HTTPException(403, { message: "This account is banned." })
	if (input.expectedBalance !== undefined && user.coins !== input.expectedBalance) {
		throw new HTTPException(409, { message: "The balance changed. Reload it before confirming." })
	}
	const next = Math.fround(user.coins + input.delta)
	if (!Number.isFinite(next) || user.coins + input.delta < 0) {
		throw new HTTPException(400, { message: input.kind === "purchase" ? "Order too expensive" : "The resulting balance must be finite and nonnegative." })
	}
	if (input.kind === "adjustment" && next === user.coins) {
		throw new HTTPException(400, { message: "This adjustment is too small to change the balance." })
	}
	const [updated] = await tx.update(users).set({ coins: next }).where(eq(users.id, input.userId)).returning({ coins: users.coins })
	const [entry] = await tx.insert(bookLedger).values({
		id: input.id, userId: input.userId, actorId: input.actorId, orderId: input.orderId,
		kind: input.kind, delta: input.delta, before: user.coins, after: updated!.coins, reason: input.reason,
	}).returning()
	return entry!
}
