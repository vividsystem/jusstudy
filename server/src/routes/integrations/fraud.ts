import { validator } from "hono-openapi";
import { createHmac, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { ENV } from "@server/lib/config";
import z from "zod"
import type { Env } from "@server/index";
import db, { type Transaction } from "@server/services/db";
import { externalFraudReviews, projectLocks, projects, projectShips, reviewHours, reviewT1Decisions, shopOrders, timeCorrections, timeEntries, users } from "@server/services/db/schema";
import { and, desc, eq, gt, isNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { currentFraudDeduction, getReviewHours } from "@server/services/db/helpers/reviews";

const TOLERANCE_SECONDS = 300

const reviewFields = z.object({
	deflateHours: z.number().nonnegative(),
	deflationReason: z.string()
})

const baseOutcomeSchema = z.object({
	deliveryId: z.uuid(),
	eventId: z.string().nonempty(),
	projectId: z.uuid(),
	projectName: z.string(),
	submitter: z.object({
		profileId: z.uuid(),
		slackId: z.string().nullable(),
		hackatimeId: z.number().nullable()
	}),
})
const outcomeSetSchema = baseOutcomeSchema.extend({
	event: z.literal("outcome.set"),
	outcome: z.object({
		status: z.enum(["approved", "rejected"]),
		reason: z.string(),
		trustScore: z.number(),
		reviewedAt: z.iso.datetime(),
		reviewerName: z.string().nullable(),
		reviewFields: reviewFields
	})
})

const outcomeClearedSchema = baseOutcomeSchema.extend({
	event: z.literal("outcome.cleared"),
	previousStatus: z.enum(["approved", "rejected"]),
	clearedAt: z.iso.datetime(),
})

const pingSchema = z.object({
	event: z.literal("ping"),
	deliveryId: z.uuid(),
	eventId: z.string(),
	sentAt: z.iso.datetime()

})

async function reviseFraudEvidence(
	tx: Transaction,
	ship: typeof projectShips.$inferSelect,
	nextState: "pre-t2" | "pre-fraud" | "failed",
	deduction?: number,
) {
	const revision = ship.reviewRevision + 1
	const priorHours = await getReviewHours(ship.id, ship.reviewRevision, tx)
	if (priorHours) await tx.insert(reviewHours).values({
		...priorHours, revision, fraudDeductionSeconds: deduction ?? priorHours.fraudDeductionSeconds,
		overlapSeconds: 0, finalSeconds: null,
	})
	let state: (typeof projectShips.$inferSelect)["state"] = nextState
	if (nextState !== "failed" && ship.state === "pre-initial") state = "pre-initial"
	if (nextState !== "failed" && ship.state === "pre-t2") {
		const [pending] = await tx.select().from(reviewT1Decisions)
			.where(and(eq(reviewT1Decisions.shipId, ship.id), eq(reviewT1Decisions.revision, ship.reviewRevision)))
		if (pending && priorHours) {
			await tx.insert(reviewT1Decisions).values({
				...pending, revision, content: { ...pending.content, revision },
			})
			state = "pre-t2"
		}
	}
	await tx.update(projectShips).set({ state, payout: null, reviewRevision: revision, requiresT2: true })
		.where(eq(projectShips.id, ship.id))
}

const robertIntegrationRoute = new Hono<Env>()
	.post("/webhook",
		validator("json", z.discriminatedUnion("event", [pingSchema, outcomeClearedSchema, outcomeSetSchema])),
		async (c) => {
			const logger = c.get("logger")
			const timestamp = c.req.header("X-Robert-Timestamp")
			const signature = c.req.header("X-Robert-Signature")
			if (!timestamp || !signature) return c.json({ message: "Unauthenticated" }, 401)
			const nowSeconds = Date.now() / 1000
			if (Math.abs(nowSeconds - Number(timestamp)) > TOLERANCE_SECONDS) return c.json({ message: "Unauthenticated" }, 401)
			const textBody = await c.req.text()
			const expected =
				'sha256=' + createHmac('sha256', ENV.FRAUD_SIGNING_SECRET).update(`${timestamp}.${textBody}`).digest('hex')
			const a = Buffer.from(expected)
			const b = Buffer.from(signature)
			if (a.length !== b.length || !timingSafeEqual(a, b)) return c.json({ message: "Bad request" }, 401)

			const payload = c.req.valid("json")
			if (payload.event === "ping") {
				logger.info({ sentAt: payload.sentAt }, "Pinged by fraud tooling")
				return c.json({ message: "Pong!" }, 200)
			}

			return await db.transaction(async (tx) => {
				const occurredAt = new Date(payload.event === "outcome.set" ? payload.outcome.reviewedAt : payload.clearedAt)
				const [target] = await tx.select({ shipId: externalFraudReviews.shipId })
					.from(externalFraudReviews).where(and(
						eq(externalFraudReviews.externalProjectId, payload.projectId),
						lte(externalFraudReviews.createdAt, occurredAt),
					)).orderBy(desc(externalFraudReviews.createdAt)).limit(1)
				if (!target) return c.json({ message: "Outdated" }, 200)
				if (payload.event === "outcome.set") {
					const finishedAt = occurredAt
					const [externalRecord] = await tx
						.update(externalFraudReviews)
						.set({
							finishedAt: finishedAt,
							passed: payload.outcome.status === "approved",
							confidence: payload.outcome.trustScore
						})
						.where(and(
							eq(externalFraudReviews.shipId, target.shipId),
							or(
								lt(externalFraudReviews.finishedAt, finishedAt),
								and(
									or(
										lt(externalFraudReviews.lastClearedAt, finishedAt),
										isNull(externalFraudReviews.lastClearedAt)
									),
									isNull(externalFraudReviews.finishedAt)
								)
							)
						)).returning()
					if (!externalRecord) return c.json({ message: "Outdated" }, 200)

					const [ship] = await tx.select().from(projectShips)
						.where(eq(projectShips.id, externalRecord.shipId)).for("update")
					if (!ship) throw new HTTPException(404, { message: "Ship not found." })
					if (ship.state === "finished" || ship.state === "changes-requested") {
						return c.json({ message: "Outcome recorded for historical ship" }, 200)
					}

					const [newer] = await tx.select({ id: projectShips.id }).from(projectShips).where(and(
						eq(projectShips.projectId, ship.projectId),
						ne(projectShips.id, ship.id),
						gt(projectShips.createdAt, ship.createdAt),
					)).limit(1)
					if (newer) return c.json({ message: "Outcome recorded for historical ship" }, 200)

					const [creator] = await tx.select({ id: projects.creatorId }).from(projects)
						.where(eq(projects.id, ship.projectId))
					if (!creator) throw new HTTPException(404, { message: "Project not found." })

					const previousDeduction = await currentFraudDeduction(ship.id, tx)
					const deduction = Math.round(3600 * payload.outcome.reviewFields.deflateHours)
					const delta = previousDeduction - deduction
					if (delta) {
						const [lastEntry] = await tx.select({ timeAnchor: timeEntries.timeAnchor }).from(timeEntries)
							.where(eq(timeEntries.projectId, ship.projectId)).orderBy(desc(timeEntries.createdAt)).limit(1)
						if (!lastEntry) throw new HTTPException(409, { message: "Ship time is unavailable." })
						const [entry] = await tx.insert(timeEntries).values({
							type: "manual", duration: delta, projectId: ship.projectId, timeAnchor: lastEntry.timeAnchor,
						}).returning({ id: timeEntries.id })
						if (!entry) throw new HTTPException(500)
						await tx.insert(timeCorrections).values({
							timeEntryId: entry.id, externalFraudCorrection: true, shipId: ship.id,
							reason: payload.outcome.reviewFields.deflationReason,
						})
						await tx.update(projects).set({ totalTime: sql`GREATEST(0, ${projects.totalTime} + ${delta})` })
							.where(eq(projects.id, ship.projectId))
					}

					await reviseFraudEvidence(tx, ship, externalRecord.passed ? "pre-t2" : "failed", deduction)

					if (!externalRecord.passed) {
						await tx
							.insert(projectLocks)
							.values({ shipId: externalRecord.shipId, projectId: ship.projectId })
							.onConflictDoNothing()

						await tx
							.update(users)
							.set({ banned: true, yswsEligible: false, type: "participant" })
							.where(eq(users.id, creator.id))

						await tx
							.delete(shopOrders)
							.where(and(
								eq(shopOrders.userId, creator.id),
								isNull(shopOrders.fulfilledAt)
							))
					}


					return c.json({ message: "Success" }, 200)
				}

				const clearedAt = occurredAt
				const [externalRecord] = await tx
					.update(externalFraudReviews)
					.set({
						finishedAt: null,
						passed: null,
						confidence: null,
						lastClearedAt: clearedAt
					})
					.where(and(
						eq(externalFraudReviews.shipId, target.shipId),
						or(
							lt(externalFraudReviews.finishedAt, clearedAt),
							and(
								or(
									lt(externalFraudReviews.lastClearedAt, clearedAt),
									isNull(externalFraudReviews.lastClearedAt)
								),
								isNull(externalFraudReviews.finishedAt)
							)

						)
					)).returning()
				if (!externalRecord) return c.json({ message: "Outdated" }, 200)

				const [ship] = await tx.select().from(projectShips)
					.where(eq(projectShips.id, externalRecord.shipId)).for("update")
				if (!ship) throw new HTTPException(404, { message: "Ship not found." })
				if (ship.state === "finished" || ship.state === "changes-requested") {
					return c.json({ message: "Outcome recorded for historical ship" }, 200)
				}
				const [active] = await tx.select({ id: projectShips.id }).from(projectShips)
					.where(and(
						eq(projectShips.projectId, ship.projectId),
						notInArray(projectShips.state, ["failed", "finished", "changes-requested"]),
					))
				if (active && active.id !== ship.id) throw new HTTPException(409, { message: "A newer ship is active." })

				await reviseFraudEvidence(tx, ship, "pre-fraud")


				return c.json({ message: "Success" }, 200)
			})
		})

export default robertIntegrationRoute;
