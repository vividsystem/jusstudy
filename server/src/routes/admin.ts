import db from "@server/services/db"
import { bookLedger, fulfilmentInvites, fulfilmentPasskeys, fulfilmentSessions, projectShips, reviewT1Decisions, reviewT2Decisions, sessions, shopOrders, staffAudit, staffGrants, users } from "@server/services/db/schema"
import { and, asc, count, desc, eq, inArray, min, or, sql, sum } from "drizzle-orm"
import { Hono } from "hono"
import { validator } from "hono-openapi"
import { HTTPException } from "hono/http-exception"
import { z } from "zod"
import type { Env } from ".."
import { requireStaff } from "@server/middleware/auth"
import { checkNda, getStaffAccess, getStaffGrants } from "@server/lib/staff"
import { changeBooks } from "@server/lib/books"
import { hasPermission, reviewPermissions, staffPermissions } from "@shared/staff"
import { issueFulfilmentCode } from "@server/lib/fulfilment-enrolment"
import { createStagingUser, stagingStaffEnabled } from "@server/lib/staging"

const userId = z.object({ id: z.string().min(1).max(100) })
const lookup = z.object({ q: z.string().trim().min(1).max(100) })
const personColumns = { id: users.id, nickname: users.nickname, name: users.name, email: users.email, slackId: users.slackId }

function orderStats() {
	return db.select({
		status: shopOrders.fulfilmentStatus, total: count(), budget: sum(shopOrders.budgetUsdCents).mapWith(Number),
		spend: sum(shopOrders.actualUsdCents).mapWith(Number), oldest: min(shopOrders.placedAt),
	}).from(shopOrders).groupBy(shopOrders.fulfilmentStatus)
}

export const adminRoute = new Hono<Env>()
	.post("/staging-users", async (c, next) => {
		if (!stagingStaffEnabled) return c.json({ message: "Not found." }, 404)
		await next()
	}, requireStaff("supa_admin"), validator("json", z.object({ name: z.string().trim().min(1).max(100) })), async c => {
		const { name } = c.req.valid("json")
		return c.json(await createStagingUser(name, c.get("user")!.id), 201)
	})
	.get("/access", async c => {
		c.header("Cache-Control", "no-store")
		const user = c.get("user")
		if (!user) return c.json({ message: "Unauthorized." }, 401)
		return c.json(await getStaffAccess(user), 200)
	})
	.get("/people", requireStaff("review_lead"), validator("query", lookup), async c => {
		const q = c.req.valid("query").q
		const admin = hasPermission(c.get("staffGrants"), "supa_admin")
		const rows = await db.select({ ...personColumns, banned: users.banned }).from(users)
			.where(or(...Object.values(personColumns).map(column => sql`strpos(lower(${column}), lower(${q})) > 0`)))
			.orderBy(asc(users.nickname)).limit(25)
		const grants = rows.length ? await db.select().from(staffGrants).where(inArray(staffGrants.userId, rows.map(row => row.id))) : []
		return c.json({ people: rows.map(row => ({
			id: row.id, nickname: row.nickname, slackId: row.slackId, banned: row.banned,
			name: admin ? row.name : null, email: admin ? row.email : null,
			grants: grants.filter(grant => grant.userId === row.id && (admin || reviewPermissions.some(permission => grant.permission === permission)))
				.map(grant => grant.permission),
		})) }, 200)
	})
	.get("/people/:id", requireStaff("supa_admin"), validator("param", userId), async c => {
		const { id } = c.req.valid("param")
		const [[person], ledger, orders, permissions] = await Promise.all([
			db.select({ ...personColumns, balance: users.coins, banned: users.banned }).from(users).where(eq(users.id, id)),
			db.select().from(bookLedger).where(eq(bookLedger.userId, id)).orderBy(desc(bookLedger.createdAt)).limit(50),
			db.select({ status: shopOrders.fulfilmentStatus, total: count() }).from(shopOrders)
				.where(eq(shopOrders.userId, id)).groupBy(shopOrders.fulfilmentStatus),
			getStaffGrants(id),
		])
		if (!person) return c.json({ message: "Participant not found." }, 404)
		return c.json({ person, ledger, orders, permissions }, 200)
	})
	.post("/people/:id/balance", requireStaff("supa_admin"), validator("param", userId), validator("json", z.object({
		requestId: z.uuid(), delta: z.number().finite().min(-1_000_000).max(1_000_000).refine(value => value !== 0),
		expectedBalance: z.number().finite(), reason: z.string().trim().min(1).max(500),
	})), async c => {
		const { id } = c.req.valid("param")
		const input = c.req.valid("json")
		const entry = await db.transaction(tx => changeBooks(tx, {
			id: input.requestId, userId: id, actorId: c.get("user")!.id,
			kind: "adjustment", delta: input.delta, reason: input.reason, expectedBalance: input.expectedBalance,
		}))
		return c.json({ entry }, 200)
	})
	.put("/people/:id/permission", requireStaff("review_lead"), validator("param", userId), validator("json", z.object({
		permission: z.enum(staffPermissions), grant: z.boolean(),
	})), async c => {
		const { id } = c.req.valid("param")
		const { permission, grant } = c.req.valid("json")
		const actorId = c.get("user")!.id
		if (!hasPermission(c.get("staffGrants"), "supa_admin") && !reviewPermissions.some(review => review === permission)) {
			return c.json({ message: "Review Leads can only manage T1 and T2 review permissions." }, 403)
		}
		if (id === actorId && permission === "supa_admin" && !grant) {
			return c.json({ message: "Ask another Supa Admin to revoke this permission." }, 400)
		}
		const [target] = await db.select().from(users).where(eq(users.id, id))
		if (!target) return c.json({ message: "Participant not found." }, 404)
		if (grant) {
			if (target.banned) return c.json({ message: "This account is banned." }, 403)
			const nda = await checkNda(target)
			if (nda !== "signed") return c.json({ message: nda === "unavailable" ?
				"NDA verification is unavailable. Try again shortly." : "This person must sign the current Hack Club NDA." }, nda === "unavailable" ? 503 : 403)
		}
		await db.transaction(async tx => {
			const [current] = await tx.select({ banned: users.banned }).from(users).where(eq(users.id, id)).for("update")
			if (!current || grant && current.banned) throw new HTTPException(409, { message: "This account changed. Refresh before retrying." })
			const [changed] = grant
				? await tx.insert(staffGrants).values({ userId: id, permission, grantedBy: actorId }).onConflictDoNothing().returning()
				: await tx.delete(staffGrants).where(and(eq(staffGrants.userId, id), eq(staffGrants.permission, permission))).returning()
			if (!changed) return
			await tx.insert(staffAudit).values({ actorId, targetId: id, action: grant ? "permission_granted" : "permission_revoked", details: { permission } })
			if (!grant && (permission === "fulfiller" || permission === "supa_admin")) {
				const canFulfil = await tx.select().from(staffGrants).where(and(eq(staffGrants.userId, id),
					inArray(staffGrants.permission, ["fulfiller", "supa_admin"])))
				if (!canFulfil.length) {
					await tx.delete(fulfilmentInvites).where(eq(fulfilmentInvites.userId, id))
					await tx.delete(fulfilmentPasskeys).where(eq(fulfilmentPasskeys.userId, id))
					await tx.delete(fulfilmentSessions).where(inArray(fulfilmentSessions.sessionId,
						tx.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, id))))
				}
			}
		})
		return c.json({ message: grant ? "Permission granted." : "Permission revoked." }, 200)
	})
	.post("/people/:id/passkey-code", requireStaff("supa_admin"), validator("param", userId),
		validator("json", z.object({ reset: z.boolean().default(false) })), async c => {
		const { id } = c.req.valid("param")
		const actorId = c.get("user")!.id
		const { reset } = c.req.valid("json")
		if (id === actorId) return c.json({ message: "Ask another Supa Admin to issue your code, or use the database operator command." }, 403)
		const invitation = await db.transaction(tx => issueFulfilmentCode(tx, id, actorId, reset))
		return c.json(invitation, 200)
	})
	.get("/shop-summary", requireStaff("shop_manager"), async c => c.json({ orders: await orderStats() }, 200))
	.get("/stats", requireStaff("supa_admin"), async c => {
		const [review, orders, adjustment, [t1], [t2]] = await Promise.all([
			db.select({
				state: projectShips.state, total: count(), payouts: sum(projectShips.payout).mapWith(Number),
				oldest: min(projectShips.createdAt),
			}).from(projectShips).groupBy(projectShips.state),
			orderStats(),
			db.select({ total: count(), books: sum(bookLedger.delta).mapWith(Number) }).from(bookLedger).where(eq(bookLedger.kind, "adjustment")),
			db.select({ hours: sql<number | null>`avg(extract(epoch from (${reviewT1Decisions.createdAt} - ${projectShips.createdAt})) / 3600)`.mapWith(Number) })
				.from(reviewT1Decisions).innerJoin(projectShips, eq(projectShips.id, reviewT1Decisions.shipId))
				.where(eq(reviewT1Decisions.revision, 1)),
			db.select({ hours: sql<number | null>`avg(extract(epoch from (${reviewT2Decisions.createdAt} - ${reviewT1Decisions.createdAt})) / 3600)`.mapWith(Number) })
				.from(reviewT2Decisions).innerJoin(reviewT1Decisions, and(eq(reviewT2Decisions.shipId, reviewT1Decisions.shipId),
					eq(reviewT2Decisions.revision, reviewT1Decisions.revision))),
		])
		return c.json({ review, orders, adjustment: adjustment[0], turnaround: { t1: t1?.hours ?? null, t2: t2?.hours ?? null } }, 200)
	})
